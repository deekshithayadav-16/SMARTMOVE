"""Generate route-hour predictions for SMARTMOVE."""

import sys
from pathlib import Path

import joblib
import numpy as np
import pandas as pd


PROJECT_ROOT = Path(__file__).resolve().parents[1]
MODEL_PATH = PROJECT_ROOT / "models" / "linear_model.pkl"
LEGACY_MODEL_PATH = PROJECT_ROOT / "model" / "linear_model.pkl"
INPUT_PATH = PROJECT_ROOT / "data" / "model_input.csv"
OUTPUT_PATH = PROJECT_ROOT / "data" / "route_hour_predictions.csv"


def load_model_bundle(path: Path):
    if not path.is_file():
        raise FileNotFoundError(f"Model bundle not found: {path}")

    try:
        bundle = joblib.load(path)
    except Exception as exc:
        raise RuntimeError(f"Could not load model bundle '{path}': {exc}") from exc

    if not isinstance(bundle, dict):
        raise ValueError("Model bundle must be a dictionary containing 'model' and 'feature_columns'.")
    if "model" not in bundle or "feature_columns" not in bundle:
        raise ValueError("Model bundle is missing 'model' or 'feature_columns'.")

    features = bundle["feature_columns"]
    if not isinstance(features, (list, tuple)):
        raise ValueError("Model bundle 'feature_columns' must be a list.")
    features = list(features)
    if len(features) != 37:
        raise ValueError(f"Expected 37 model features, but found {len(features)}.")
    if len(set(features)) != len(features):
        raise ValueError("Model bundle 'feature_columns' contains duplicate names.")

    return bundle["model"], features


def load_input(path: Path) -> pd.DataFrame:
    if not path.is_file():
        raise FileNotFoundError(f"Model input CSV not found: {path}")

    try:
        data = pd.read_csv(path)
    except Exception as exc:
        raise RuntimeError(f"Could not read model input CSV '{path}': {exc}") from exc

    if data.empty:
        raise ValueError("Model input CSV is empty.")
    return data


def validate_and_prepare(data: pd.DataFrame, features: list[str]) -> pd.DataFrame:
    required = ["route_short_name", "hour", *features]
    missing = [column for column in required if column not in data.columns]
    if missing:
        raise ValueError(f"Model input CSV is missing required columns: {', '.join(missing)}")

    prepared = data[required].copy()
    if prepared["route_short_name"].isna().any():
        raise ValueError("Model input CSV contains missing route_short_name values.")
    if prepared["hour"].isna().any():
        raise ValueError("Model input CSV contains missing hour values.")

    for column in ["hour", *features]:
        prepared[column] = pd.to_numeric(prepared[column], errors="coerce")
    invalid = [column for column in ["hour", *features] if prepared[column].isna().any()]
    if invalid:
        raise ValueError(
            "Model input contains missing or non-numeric values in columns: "
            + ", ".join(invalid)
        )
    if not np.isfinite(prepared[["hour", *features]].to_numpy(dtype=float)).all():
        raise ValueError("Model input contains infinite values in numeric columns.")

    return prepared


def generate_route_hour_predictions(
    model, data: pd.DataFrame, features: list[str]
) -> pd.DataFrame:
    try:
        predictions = model.predict(data[features])
    except Exception as exc:
        raise RuntimeError(f"Model prediction failed: {exc}") from exc

    predictions = np.asarray(predictions, dtype=float)
    if predictions.ndim != 1 or len(predictions) != len(data):
        raise ValueError("Model returned an unexpected prediction shape.")
    if not np.isfinite(predictions).all():
        raise ValueError("Model returned non-finite predictions.")

    result = data[["route_short_name", "hour"]].copy()
    result["predicted_passengers"] = np.maximum(predictions, 0.0)
    result = (
        result.groupby(["route_short_name", "hour"], as_index=False)["predicted_passengers"]
        .sum()
        .rename(columns={"hour": "time_slot"})
    )
    return result[["route_short_name", "time_slot", "predicted_passengers"]]


def main() -> int:
    try:
        model_path = MODEL_PATH
        if not model_path.is_file() and LEGACY_MODEL_PATH.is_file():
            model_path = LEGACY_MODEL_PATH
        model, features = load_model_bundle(model_path)
        data = load_input(INPUT_PATH)
        prepared = validate_and_prepare(data, features)
        predictions = generate_route_hour_predictions(model, prepared, features)
        predictions.to_csv(OUTPUT_PATH, index=False)
        print(f"Saved {len(predictions)} route-hour predictions to {OUTPUT_PATH}")
        return 0
    except (OSError, ValueError, RuntimeError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())