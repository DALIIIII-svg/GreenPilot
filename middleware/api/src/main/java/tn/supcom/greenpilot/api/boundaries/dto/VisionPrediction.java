package tn.supcom.greenpilot.api.boundaries.dto;

/** Immediate result from the plant photo classifier. */
public record VisionPrediction(String label, float confidence) {
}
