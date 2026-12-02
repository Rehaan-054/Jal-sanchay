from dotenv import load_dotenv
load_dotenv()

import logging
import os
from flask import Flask, jsonify
from flask_cors import CORS
from config.database import init_database
from config.gee import init_earth_engine, get_gee_status
from routes.satellite_routes import satellite_bp
from routes.auth_routes import auth_bp

logger = logging.getLogger(__name__)


def create_app():
    app = Flask(__name__)
    CORS(app)
    app.register_blueprint(satellite_bp)
    app.register_blueprint(auth_bp)

    try:
        init_database()
    except Exception as db_err:
        logger.warning("MongoDB not initialized on startup: %s", db_err)

    init_earth_engine()

    @app.route("/", methods=["GET"])
    def index():
        return jsonify({
            "status": "success",
            "message": "Jal Sanchay Google Earth Engine API",
            "earth_engine": get_gee_status(),
            "available_routes": [
                "/api/health",
                "/api/composite",
                "/api/timeseries",
                "/api/download/geotiff",
                "/api/pond/analyze",
                "/api/analyze",
                "/api/chat",
            ],
        })

    return app


app = create_app()

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    app.run(host="0.0.0.0", port=port, debug=os.environ.get("FLASK_DEBUG", "false").lower() == "true")