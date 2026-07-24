import { exec } from 'child_process';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { getDb } from './database.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function generateVideoWalkthrough(runId: string, onProgress: (msg: string) => void) {
  const screenshotsDir = path.resolve(__dirname, '..', 'screenshots', runId);
  const rawWebmPath = path.join(screenshotsDir, 'walkthrough-raw.webm');
  const narrationWavPath = path.join(screenshotsDir, 'narration.wav');
  const finalMp4Path = path.join(screenshotsDir, 'walkthrough.mp4');

  if (!fs.existsSync(rawWebmPath)) {
    onProgress('No raw webm recording found. Skipping walkthrough compilation.');
    return;
  }

  onProgress('Compiling test narration script...');
  const db = await getDb();
  const run = await db.get('SELECT * FROM test_runs WHERE id = ?', runId);
  const states = await db.all('SELECT * FROM page_states WHERE run_id = ?', runId);

  // Compile speech script
  let script = `This is the AppLens A.I. test walkthrough for ${run.url}. `;
  script += `We navigated through ${states.length} different screen states. `;

  for (let i = 0; i < states.length; i++) {
    const state = states[i];
    const urlSlug = state.url.replace(/^(https?:\/\/)?(www\.)?/, '').split('/')[0] || 'app';
    script += `On screen ${i + 1}, at ${urlSlug}. `;
    
    // Add insights for this state
    const insights = await db.all('SELECT * FROM agent_insights WHERE state_id = ? AND severity = ?', state.id, 'critical');
    if (insights.length > 0) {
      script += `We identified a critical bug: ${insights[0].insight_text} `;
    } else {
      script += `Everything looked normal here. `;
    }
  }
  script += 'Test run completed successfully. Thank you.';

  onProgress(`Narration Script: "${script}"`);

  // 1. Generate Voice Narration via Windows PowerShell SAPI
  onProgress('Synthesizing speech via Windows SAPI...');
  try {
    await runSpeechSynthesis(narrationWavPath, script);
    onProgress('Speech synthesis completed successfully.');
  } catch (err: any) {
    onProgress(`Warning: Speech synthesis failed: ${err.message}. Walkthrough video will have no voiceover.`);
  }

  // 2. Mix Webm + Wav into Mp4 using FFmpeg
  if (fs.existsSync(narrationWavPath)) {
    onProgress('Mixing video and audio using FFmpeg...');
    try {
      await runFFmpegMix(rawWebmPath, narrationWavPath, finalMp4Path);
      onProgress(`Walkthrough video generated successfully! Saved to: ${finalMp4Path}`);
    } catch (err: any) {
      onProgress(`Warning: FFmpeg mixing failed: ${err.message}. Walkthrough video is not available.`);
    }
  } else {
    // Transcode raw webm to mp4 directly if narration failed
    onProgress('Transcoding webm to mp4 directly (no voice)...');
    try {
      await runFFmpegTranscode(rawWebmPath, finalMp4Path);
      onProgress(`Walkthrough video generated (no audio): ${finalMp4Path}`);
    } catch (err: any) {
      onProgress(`Warning: FFmpeg transcoding failed: ${err.message}`);
    }
  }
}

function runSpeechSynthesis(wavPath: string, text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    // Escaping text for PowerShell
    const escapedText = text.replace(/"/g, '`"');
    const psCommand = `
      Add-Type -AssemblyName System.Speech;
      $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer;
      $synth.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::Female);
      $synth.SetOutputToWaveFile('${wavPath}');
      $synth.Speak("${escapedText}");
      $synth.Dispose();
    `;

    exec(`powershell -Command "${psCommand.replace(/\n/g, ' ')}"`, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(stderr || err.message));
      } else {
        resolve();
      }
    });
  });
}

function runFFmpegMix(webmPath: string, wavPath: string, mp4Path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    // mix video and audio, trim to shortest, transcode to x264/aac mp4
    const cmd = `ffmpeg -y -i "${webmPath}" -i "${wavPath}" -c:v libx264 -c:a aac -map 0:v:0 -map 1:a:0 -shortest "${mp4Path}"`;
    exec(cmd, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(stderr || err.message));
      } else {
        resolve();
      }
    });
  });
}

function runFFmpegTranscode(webmPath: string, mp4Path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const cmd = `ffmpeg -y -i "${webmPath}" -c:v libx264 -an "${mp4Path}"`;
    exec(cmd, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(stderr || err.message));
      } else {
        resolve();
      }
    });
  });
}
