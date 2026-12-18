package tn.supcom.greenpilot.api.boundaries;

import jakarta.enterprise.context.RequestScoped;
import jakarta.inject.Inject;
import jakarta.validation.Valid;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.core.SecurityContext;
import tn.supcom.greenpilot.api.boundaries.dto.VisionPredictionRequest;
import tn.supcom.greenpilot.api.controllers.managers.AccessManager;
import tn.supcom.greenpilot.api.controllers.managers.VisionManager;
import tn.supcom.greenpilot.core.boundaries.ApiError;
import tn.supcom.greenpilot.core.security.Principals;
import tn.supcom.greenpilot.core.security.Scopes;
import tn.supcom.greenpilot.core.security.Secured;

import java.util.Base64;

/** Classifies one grower's plant photo without storing it. */
@Path("/vision")
@RequestScoped
@Produces(MediaType.APPLICATION_JSON)
@Consumes(MediaType.APPLICATION_JSON)
@Secured(scopes = Scopes.READ)
public class VisionResource {

    private static final int MAX_IMAGE_BYTES = 6 * 1024 * 1024;

    @Inject AccessManager access;
    @Inject VisionManager vision;
    @Context SecurityContext securityContext;

    @POST
    @Path("/predict")
    public Response predict(@Valid VisionPredictionRequest request) {
        access.requireSite(Principals.of(securityContext), request.siteId());
        if (request.image().length() > (MAX_IMAGE_BYTES * 4L / 3L) + 16) {
            throw ApiError.of(Response.Status.BAD_REQUEST, "Image is too large. Choose a smaller photo.");
        }
        final byte[] image;
        try {
            image = Base64.getDecoder().decode(request.image());
        } catch (IllegalArgumentException e) {
            throw ApiError.of(Response.Status.BAD_REQUEST, "The photo could not be read.");
        }
        if (image.length == 0 || image.length > MAX_IMAGE_BYTES) {
            throw ApiError.of(Response.Status.BAD_REQUEST, "Image is too large or empty.");
        }
        return Response.ok(vision.predict(image)).build();
    }
}
