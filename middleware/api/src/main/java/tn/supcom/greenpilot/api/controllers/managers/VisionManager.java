package tn.supcom.greenpilot.api.controllers.managers;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;
import jakarta.enterprise.context.ApplicationScoped;
import tn.supcom.greenpilot.api.boundaries.dto.VisionPrediction;
import tn.supcom.greenpilot.core.boundaries.ApiError;

import javax.imageio.ImageIO;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.FloatBuffer;
import java.util.Map;
import java.util.logging.Level;
import java.util.logging.Logger;

/** Runs the exported YOLO11n-cls model on the API server. */
@ApplicationScoped
public class VisionManager {

    private static final Logger LOG = Logger.getLogger(VisionManager.class.getName());
    private static final int SIZE = 224;
    // The exported model metadata confirms this class order: {0: 'Bacterial_Spot', 1: 'Healthy'}.
    private static final String[] LABELS = {"Bacterial_Spot", "Healthy"};

    private volatile OrtSession session;
    private volatile OrtEnvironment environment;

    public VisionPrediction predict(byte[] bytes) {
        try {
            BufferedImage source = ImageIO.read(new ByteArrayInputStream(bytes));
            if (source == null || source.getWidth() < 16 || source.getHeight() < 16
                    || source.getWidth() > 12000 || source.getHeight() > 12000) {
                throw ApiError.of(jakarta.ws.rs.core.Response.Status.BAD_REQUEST,
                        "Choose a valid photo of a plant.");
            }
            BufferedImage resized = new BufferedImage(SIZE, SIZE, BufferedImage.TYPE_INT_RGB);
            Graphics2D graphics = resized.createGraphics();
            graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
            graphics.drawImage(source, 0, 0, SIZE, SIZE, null);
            graphics.dispose();

            float[] input = new float[3 * SIZE * SIZE];
            for (int y = 0; y < SIZE; y++) {
                for (int x = 0; x < SIZE; x++) {
                    int rgb = resized.getRGB(x, y);
                    int pixel = y * SIZE + x;
                    input[pixel] = ((rgb >> 16) & 0xff) / 255f;
                    input[SIZE * SIZE + pixel] = ((rgb >> 8) & 0xff) / 255f;
                    input[2 * SIZE * SIZE + pixel] = (rgb & 0xff) / 255f;
                }
            }

            ensureModel();
            try (OnnxTensor tensor = OnnxTensor.createTensor(environment,
                    FloatBuffer.wrap(input), new long[]{1, 3, SIZE, SIZE});
                 OrtSession.Result results = session.run(Map.of(session.getInputNames().iterator().next(), tensor))) {
                float[][] scores = (float[][]) results.get(0).getValue();
                int best = scores[0][0] >= scores[0][1] ? 0 : 1;
                return new VisionPrediction(LABELS[best], scores[0][best]);
            }
        } catch (jakarta.ws.rs.WebApplicationException e) {
            throw e;
        } catch (IOException e) {
            throw ApiError.of(jakarta.ws.rs.core.Response.Status.BAD_REQUEST, "The photo could not be read.");
        } catch (Exception e) {
            LOG.log(Level.SEVERE, "Plant photo analysis failed", e);
            throw ApiError.of(jakarta.ws.rs.core.Response.Status.SERVICE_UNAVAILABLE,
                    "Plant analysis is temporarily unavailable.");
        }
    }

    private synchronized void ensureModel() throws Exception {
        if (session != null) return;
        environment = OrtEnvironment.getEnvironment();
        try (var options = new OrtSession.SessionOptions();
             var model = VisionManager.class.getResourceAsStream("/vision/best.onnx")) {
            if (model == null) throw new IOException("Bundled vision model is missing");
            session = environment.createSession(model.readAllBytes(), options);
        }
    }
}
