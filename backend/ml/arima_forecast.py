
import os
import math
import numpy as np
import pandas as pd
from statsmodels.tsa.arima.model import ARIMA

DATA_PATH = os.path.join(
    os.path.dirname(__file__),
    "data",
    "smart_mobility_dataset.csv"
)

# Generic 24-hour traffic profile.
# Used ONLY for illustrative simulation, not as real city-specific data.
DIURNAL_24H_PATTERN = np.array([
    18.2, 15.4, 13.8, 16.5, 24.1, 38.6, 54.2, 74.8,
    86.4, 79.1, 58.7, 52.3, 55.8, 54.1, 57.6, 66.2,
    78.5, 89.4, 83.1, 69.8, 53.4, 42.1, 31.5, 23.0
], dtype=float)

# Controls the strength of the simulated daily traffic pattern.
# Lower value = flatter curve.
DIURNAL_STRENGTH = 0.20


def haversine(lat1, lon1, lat2, lon2):
    """
    Calculate geographical distance between two coordinates.
    Returns distance in kilometres.
    """

    R = 6371.0

    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)

    a = (
        math.sin(dlat / 2.0) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(dlon / 2.0) ** 2
    )

    return R * 2.0 * math.atan2(
        math.sqrt(a),
        math.sqrt(1.0 - a)
    )


def load_dataset():
    """
    Load traffic dataset and calculate congestion index.
    """

    if not os.path.exists(DATA_PATH):
        print("[ARIMA] Dataset file not found:", DATA_PATH)
        return pd.DataFrame()

    try:
        df = pd.read_csv(DATA_PATH)

        required_columns = [
            "Timestamp",
            "Road_Occupancy_%",
            "Vehicle_Count",
            "Traffic_Speed_kmh"
        ]

        for column in required_columns:
            if column not in df.columns:
                raise ValueError(
                    f"Missing required column: {column}"
                )

        df["Timestamp"] = pd.to_datetime(
            df["Timestamp"],
            errors="coerce"
        )

        df = df.dropna(
            subset=[
                "Timestamp",
                "Road_Occupancy_%",
                "Vehicle_Count",
                "Traffic_Speed_kmh"
            ]
        )

        df = df.sort_values("Timestamp")

        if df.empty:
            return pd.DataFrame()

        congestion = (
            0.45 * df["Road_Occupancy_%"]
            + 0.35 * df["Vehicle_Count"]
            - 0.20 * df["Traffic_Speed_kmh"]
        )

        c_min = congestion.min()
        c_max = congestion.max()

        df["congestion_index"] = (
            (congestion - c_min)
            / (c_max - c_min + 1e-6)
        ) * 100.0

        return df

    except Exception as e:
        print("[ARIMA] Dataset load exception:", e)
        return pd.DataFrame()


def get_traffic_tier(value):
    """
    Classify congestion level.
    """

    if value >= 70:
        return "Severe"

    elif value >= 45:
        return "Moderate"

    return "Smooth"


def generate_24h_arima_forecast(
    current_hour=8,
    start_lat=17.3850,
    start_lon=78.4867,
    dest_lat=17.4435,
    dest_lon=78.3772,
    simulate_outside_dataset=True
):
    """
    Generate a 24-hour traffic congestion forecast.

    ARIMA(1,0,1) is fitted using the available hourly dataset.

    When simulate_outside_dataset=True, a generic diurnal
    traffic pattern is added to create an illustrative
    daily traffic scenario.

    IMPORTANT:
    The simulated profile is not a validated forecast
    for a particular city or location.
    """

    current_hour = int(current_hour) % 24

    # Retain geographical distance calculation for route information.
    # Distance is NOT used as a direct congestion adjustment.
    distance = haversine(
        start_lat,
        start_lon,
        dest_lat,
        dest_lon
    )

    df = load_dataset()

    if df.empty:
        print("[ARIMA] Dataset unavailable.")
        return {
            "forecast": [],
            "forecast_type": "unavailable",
            "is_simulated": False,
            "distance_km": round(distance, 2)
        }

    # --------------------------------------------------
    # 1. Create hourly congestion time series
    # --------------------------------------------------

    df["hour"] = df["Timestamp"].dt.floor("h")

    traffic = (
        df.groupby("hour")["congestion_index"]
        .mean()
        .sort_index()
        .asfreq("h")
    )

    # Fill any missing hourly observations.
    traffic = traffic.interpolate(
        method="time"
    ).ffill().bfill()

    if len(traffic) < 10:
        print("[ARIMA] Insufficient hourly observations.")
        return {
            "forecast": [],
            "forecast_type": "unavailable",
            "is_simulated": False,
            "distance_km": round(distance, 2)
        }

    try:

        # --------------------------------------------------
        # 2. Fit ARIMA(1,0,1)
        # --------------------------------------------------

        model = ARIMA(
            traffic,
            order=(1, 0, 1),
            enforce_stationarity=False,
            enforce_invertibility=False
        )

        fitted = model.fit()

        # --------------------------------------------------
        # 3. Generate 24-hour statistical forecast
        # --------------------------------------------------

        forecast_result = fitted.get_forecast(
            steps=24
        )

        predictions = forecast_result.predicted_mean

        confidence = forecast_result.conf_int(
            alpha=0.05
        )

        result = []

        # Center the generic traffic profile around zero.
        # This adds variation without simply raising
        # every forecast value.
        seasonal_pattern = (
            DIURNAL_24H_PATTERN
            - DIURNAL_24H_PATTERN.mean()
        )

        # --------------------------------------------------
        # 4. Generate final forecast
        # --------------------------------------------------

        for i in range(24):

            dt = predictions.index[i]

            base_prediction = float(
                predictions.iloc[i]
            )

            lower_base = float(
                confidence.iloc[i, 0]
            )

            upper_base = float(
                confidence.iloc[i, 1]
            )

            # ARIMA baseline forecast.
            predicted_value = base_prediction

            if simulate_outside_dataset:

                # Add a subtle illustrative daily pattern.
                seasonal_effect = (
                    seasonal_pattern[dt.hour]
                    * DIURNAL_STRENGTH
                )

                predicted_value += seasonal_effect

            # Keep congestion values within 0-100.
            predicted_value = float(
                np.clip(
                    predicted_value,
                    0.0,
                    100.0
                )
            )

            # These are the original ARIMA confidence
            # bounds, not calibrated intervals for the
            # hybrid simulated curve.
            lower_bound = float(
                np.clip(
                    lower_base,
                    0.0,
                    100.0
                )
            )

            upper_bound = float(
                np.clip(
                    upper_base,
                    0.0,
                    100.0
                )
            )

            tier = get_traffic_tier(
                predicted_value
            )

            result.append({

                "hour_label": dt.strftime("%H:%M"),

                "arima_congestion_index": round(
                    predicted_value,
                    1
                ),

                "lower_bound_95ci": round(
                    lower_bound,
                    1
                ),

                "upper_bound_95ci": round(
                    upper_bound,
                    1
                ),

                "traffic_tier": tier,

                "is_simulated": bool(
                    simulate_outside_dataset
                )

            })

        # --------------------------------------------------
        # 5. Return forecast
        # --------------------------------------------------

        return {

            "forecast": result,

            "forecast_type": (
                "simulated_diurnal_scenario"
                if simulate_outside_dataset
                else "arima_statistical_forecast"
            ),

            "is_simulated": bool(
                simulate_outside_dataset
            ),

            "model": "ARIMA(1,0,1)",

            "distance_km": round(
                distance,
                2
            )

        }

    except Exception as e:

        print("[ARIMA] Forecast error:", e)

        return {
            "forecast": [],
            "forecast_type": "error",
            "is_simulated": False,
            "distance_km": round(distance, 2)
        }


# --------------------------------------------------
# TEST THE FORECAST
# --------------------------------------------------

if __name__ == "__main__":

    output = generate_24h_arima_forecast(
        current_hour=14,
        start_lat=48.8566,
        start_lon=2.3522,
        dest_lat=59.9139,
        dest_lon=10.7522,
        simulate_outside_dataset=True
    )

    print("\n========== ARIMA FORECAST ==========")

    print("Model:", output.get("model"))

    print("Forecast type:", output.get("forecast_type"))

    print("Simulated:", output.get("is_simulated"))

    print("Distance:", output.get("distance_km"), "km")

    print("Generated forecasts:", len(output["forecast"]))

    for item in output["forecast"]:
        print(item)
