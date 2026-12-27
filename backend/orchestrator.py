"""End-to-end SMARTMOVE prediction and bus-allocation pipeline."""

import sys
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

PREDICTION_OUTPUT = PROJECT_ROOT / "data" / "route_hour_predictions.csv"


def run_pipeline() -> int:
    try:
        from backend import prediction
        from allocation import config, data_loader
        from allocation.bus_allocation import run_allocation

        print("Starting ML prediction...")
        prediction_status = prediction.main()
        if prediction_status != 0:
            print("ML prediction failed; allocation will not continue.", file=sys.stderr)
            return prediction_status

        print(f"ML prediction completed. Loading demand from {PREDICTION_OUTPUT}...")
        selected_routes = data_loader.load_selected_routes()
        routes = selected_routes["route_short_name"].tolist()
        demand = data_loader._read_csv(
            PREDICTION_OUTPUT,
            dtype={"route_short_name": str},
        )
        validated_demand = data_loader.validate_demand(demand, routes)

        print("Running OR-Tools bus allocation...")
        allocation_results, allocation_info = run_allocation(validated_demand)

        config.OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
        results_path = config.OUTPUT_DIR / "allocation_results.csv"
        allocation_results.to_csv(results_path, index=False)

        print(f"Allocation completed. Solver: {allocation_info}")
        print(f"Allocation results saved to {results_path}")
        return 0
    except (ImportError, OSError, ValueError, RuntimeError) as exc:
        print(f"Pipeline error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(run_pipeline())
