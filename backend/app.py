
import os
from pathlib import Path
import sys
import csv
from flask import (
    Flask,
    send_from_directory,
    jsonify,
    session,
    redirect,
    make_response,
)

from auth import auth_bp, init_auth_db

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"

app = Flask(__name__)
_dashboard_cache = None

# Session configuration
# Session configuration
secret_key = os.environ.get("SMARTMOVE_SECRET_KEY")

if not secret_key:
    raise RuntimeError(
        "SMARTMOVE_SECRET_KEY environment variable is not configured."
    )

app.config["SECRET_KEY"] = secret_key
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"

# Register authentication routes
app.register_blueprint(auth_bp)

# Initialize user database
init_auth_db()
# Read CSV data as JSON-compatible dictionaries
def read_csv_file(file_path):
    with open(file_path, "r", newline="", encoding="utf-8-sig") as file:
        return list(csv.DictReader(file))
@app.route("/")
def home():
    return send_from_directory(FRONTEND_DIR, "index.html")


# Protect dashboard: login required
@app.route("/dashboard.html")
def dashboard_page():
    if "user_id" not in session:
        return redirect("/login.html")

    response = make_response(
        send_from_directory(FRONTEND_DIR, "dashboard.html")
    )
    response.headers["Cache-Control"] = "no-store"
    return response


# Serve other frontend pages, CSS, JavaScript and images
@app.route("/<path:filename>")
def frontend_files(filename):
    return send_from_directory(FRONTEND_DIR, filename)


# Serve project data CSV files
@app.route("/data/<path:filename>")
def data_files(filename):
    return send_from_directory(BASE_DIR / "data", filename)


@app.route("/outputs/<path:filename>")
def output_files(filename):
    return send_from_directory(BASE_DIR / "outputs", filename)


@app.route("/api/dashboard/data", methods=["POST"])
def dashboard_data():

    global _dashboard_cache

    if "user_id" not in session:
        return jsonify({"error": "Please log in first."}), 401

    try:
        # Use cached results if the pipeline has already run.
        if _dashboard_cache is not None:
            print("Using cached SMARTMOVE dashboard data...")

            return jsonify(_dashboard_cache)

        if str(BASE_DIR) not in sys.path:
            sys.path.insert(0, str(BASE_DIR))

        from backend.orchestrator import run_pipeline

        print("Running SMARTMOVE pipeline for dashboard...")

        pipeline_status = run_pipeline()

        if pipeline_status != 0:
            return jsonify({
                "error": "ML prediction or bus allocation failed."
            }), 500

        prediction_file = BASE_DIR / "data" / "route_hour_predictions.csv"
        allocation_file = BASE_DIR / "outputs" / "allocation_results.csv"

        if not prediction_file.exists() or not allocation_file.exists():
            return jsonify({
                "error": "Pipeline output files were not found."
            }), 500

        predictions = read_csv_file(prediction_file)
        allocations = read_csv_file(allocation_file)

        _dashboard_cache = {
            "status": "success",
            "message": "SMARTMOVE pipeline completed successfully.",
            "predictions": predictions,
            "allocations": allocations
        }

        print("SMARTMOVE dashboard data cached successfully.")

        return jsonify(_dashboard_cache)

    except Exception as exc:
        print(f"Dashboard API error: {exc}")

        return jsonify({
            "error": str(exc)
        }), 500

@app.route("/api/health")
def health():
    return jsonify({"status": "SMARTMOVE backend running"})


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=8000, debug=False)
