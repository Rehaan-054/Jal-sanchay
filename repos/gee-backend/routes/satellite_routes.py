from flask import Blueprint
from controllers.satellite_controller import (
    health_check,
    api_health,
    composite,
    timeseries,
    download_geotiff,
    pond_analyze,
    analyze_rag,
    chat_rag,
)

satellite_bp = Blueprint("satellite", __name__)

# -------------------- HEALTH -------------------- #
satellite_bp.route("/health", methods=["GET"])(health_check)
satellite_bp.route("/api/health", methods=["GET"])(api_health)

# -------------------- SATELLITE APIs -------------------- #
satellite_bp.route("/api/composite", methods=["POST", "OPTIONS"])(composite)
satellite_bp.route("/api/timeseries", methods=["POST", "OPTIONS"])(timeseries)
satellite_bp.route("/api/download/geotiff", methods=["GET", "POST", "OPTIONS"])(download_geotiff)
satellite_bp.route("/api/pond/analyze", methods=["POST", "OPTIONS"])(pond_analyze)

# -------------------- RAG APIs -------------------- #
satellite_bp.route("/api/analyze", methods=["POST"])(analyze_rag)
satellite_bp.route("/api/chat", methods=["POST"])(chat_rag)