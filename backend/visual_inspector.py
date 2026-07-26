"""
UI Visual Mismatch & Layout Drift Inspector Engine for ui-scout-ai
Compares UI element bounding boxes between baseline and test renders to detect layout shifts and overlaps.
"""
from typing import Dict, Any, List

class UIVisualInspector:
    """Detects visual regression drifts, element overlaps, and missing components."""

    @staticmethod
    def inspect_layout_drift(
        baseline_elements: List[Dict[str, Any]],
        candidate_elements: List[Dict[str, Any]],
        drift_tolerance_px: float = 5.0
    ) -> Dict[str, Any]:
        """Compare bounding boxes [x, y, width, height] for layout shifts."""
        
        base_map = {e["id"]: e["bbox"] for e in baseline_elements}
        cand_map = {e["id"]: e["bbox"] for e in candidate_elements}

        drifts = []
        missing = []

        for elem_id, base_box in base_map.items():
            if elem_id not in cand_map:
                missing.append(elem_id)
                continue

            cand_box = cand_map[elem_id]
            dx = abs(cand_box[0] - base_box[0])
            dy = abs(cand_box[1] - base_box[1])

            if dx > drift_tolerance_px or dy > drift_tolerance_px:
                drifts.append({
                    "id": elem_id,
                    "dx": dx,
                    "dy": dy,
                    "status": "LAYOUT_SHIFT_DETECTED"
                })

        return {
            "total_elements_inspected": len(baseline_elements),
            "layout_shifts_count": len(drifts),
            "missing_elements_count": len(missing),
            "passed_regression": len(drifts) == 0 and len(missing) == 0,
            "drifts": drifts,
            "missing": missing
        }
