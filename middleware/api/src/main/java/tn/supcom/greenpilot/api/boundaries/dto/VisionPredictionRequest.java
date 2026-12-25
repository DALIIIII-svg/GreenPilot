package tn.supcom.greenpilot.api.boundaries.dto;

import jakarta.validation.constraints.NotBlank;

/** POST /vision/predict. The image is a base64-encoded JPEG prepared by the Front Office. */
public record VisionPredictionRequest(@NotBlank String siteId, @NotBlank String image) {
}
