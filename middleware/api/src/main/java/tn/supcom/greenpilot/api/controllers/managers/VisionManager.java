package tn.supcom.greenpilot.api.controllers.managers;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtException;
import ai.onnxruntime.OrtSession;
import jakarta.annotation.PreDestroy;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.ws.rs.WebApplicationException;
import jakarta.ws.rs.core.Response;
import tn.supcom.greenpilot.api.boundaries.dto.VisionPrediction;
import tn.supcom.greenpilot.core.boundaries.ApiError;

import javax.imageio.ImageIO;
import javax.imageio.ImageReadParam;
import javax.imageio.ImageReader;
import javax.imageio.stream.ImageInputStream;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.FloatBuffer;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.logging.Level;
import java.util.logging.Logger;

/** Runs the exported YOLO11n-cls model on the API server. */
@ApplicationScoped
public class VisionManager {

    private static final Logger LOG = Logger.getLogger(VisionManager.class.getName());
    static final int SIZE = 224;
    // The exported model metadata confirms this class order: {0: 'Bacterial_Spot', 1: 'Healthy'}.
    static final String[] LABELS = {"Bacterial_Spot", "Healthy"};
    static final int MIN_SIDE = 16;
    static final int MAX_SIDE = 12_000;
    /** Larger photos are subsampled while decoding, so a big photo never fills the heap. */
    static final int DECODE_SIDE = 2_048;
    private static final String MODEL = "/vision/best.onnx";

    /** At most this many photos are analysed at once; the others wait briefly, then get 503. */
    private final Semaphore slots = new Semaphore(Math.max(1, Runtime.getRuntime().availableProcessors() / 2));

    private OrtEnvironment environment;
    private volatile OrtSession session;

    public VisionPrediction predict(byte[] bytes) {
        final float[] input;
        try {
            input = toTensor(decode(bytes));
        } catch (InvalidPhotoException e) {
            throw ApiError.of(Response.Status.BAD_REQUEST, e.getMessage());
        }
        boolean acquired = false;
        try {
            acquired = slots.tryAcquire(10, TimeUnit.SECONDS);
            if (!acquired) {
                throw ApiError.of(Response.Status.SERVICE_UNAVAILABLE, "Plant analysis is busy. Try again in a moment.");
            }
            OrtSession model = model();
            try (OnnxTensor tensor = OnnxTensor.createTensor(environment,
                    FloatBuffer.wrap(input), new long[]{1, 3, SIZE, SIZE});
                 OrtSession.Result results = model.run(Map.of(model.getInputNames().iterator().next(), tensor))) {
                float[][] scores = (float[][]) results.get(0).getValue();
                int best = scores[0][0] >= scores[0][1] ? 0 : 1;
                return new VisionPrediction(LABELS[best], scores[0][best]);
            }
        } catch (WebApplicationException e) {
            throw e;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw ApiError.of(Response.Status.SERVICE_UNAVAILABLE, "Plant analysis is temporarily unavailable.");
        } catch (Exception e) {
            LOG.log(Level.SEVERE, "Plant photo analysis failed", e);
            throw ApiError.of(Response.Status.SERVICE_UNAVAILABLE, "Plant analysis is temporarily unavailable.");
        } finally {
            if (acquired) slots.release();
        }
    }

    /**
     * Reads the size from the image header first and rejects it before any pixel is decoded,
     * then decodes with subsampling so the decoded image stays near {@link #DECODE_SIDE}.
     */
    static BufferedImage decode(byte[] bytes) throws InvalidPhotoException {
        try (ImageInputStream in = ImageIO.createImageInputStream(new ByteArrayInputStream(bytes))) {
            Iterator<ImageReader> readers = in == null ? null : ImageIO.getImageReaders(in);
            if (readers == null || !readers.hasNext()) throw invalidPhoto();
            ImageReader reader = readers.next();
            try {
                reader.setInput(in, true, true);
                int width = reader.getWidth(0);
                int height = reader.getHeight(0);
                if (width < MIN_SIDE || height < MIN_SIDE || width > MAX_SIDE || height > MAX_SIDE) {
                    throw invalidPhoto();
                }
                ImageReadParam param = reader.getDefaultReadParam();
                int step = Math.max(1, Math.max(width, height) / DECODE_SIDE);
                param.setSourceSubsampling(step, step, 0, 0);
                BufferedImage image = reader.read(0, param);
                if (image == null) throw invalidPhoto();
                return image;
            } finally {
                reader.dispose();
            }
        } catch (IOException | RuntimeException e) {
            throw new InvalidPhotoException("The photo could not be read.");
        }
    }

    /**
     * Same preprocessing as Ultralytics classification: resize the shortest side to 224,
     * crop the 224 x 224 centre, RGB scaled to [0, 1], CHW order.
     */
    static float[] toTensor(BufferedImage source) {
        BufferedImage image = source;
        // Halve big images step by step first: one bilinear jump from 2000 px to 224 px aliases badly.
        while (Math.min(image.getWidth(), image.getHeight()) >= SIZE * 2) {
            image = scale(image, image.getWidth() / 2, image.getHeight() / 2);
        }
        double factor = (double) SIZE / Math.min(image.getWidth(), image.getHeight());
        int width = Math.max(SIZE, (int) Math.round(image.getWidth() * factor));
        int height = Math.max(SIZE, (int) Math.round(image.getHeight() * factor));

        BufferedImage cropped = new BufferedImage(SIZE, SIZE, BufferedImage.TYPE_INT_RGB);
        Graphics2D graphics = cropped.createGraphics();
        graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
        graphics.drawImage(image, (SIZE - width) / 2, (SIZE - height) / 2, width, height, null);
        graphics.dispose();

        float[] input = new float[3 * SIZE * SIZE];
        for (int y = 0; y < SIZE; y++) {
            for (int x = 0; x < SIZE; x++) {
                int rgb = cropped.getRGB(x, y);
                int pixel = y * SIZE + x;
                input[pixel] = ((rgb >> 16) & 0xff) / 255f;
                input[SIZE * SIZE + pixel] = ((rgb >> 8) & 0xff) / 255f;
                input[2 * SIZE * SIZE + pixel] = (rgb & 0xff) / 255f;
            }
        }
        return input;
    }

    private static BufferedImage scale(BufferedImage image, int width, int height) {
        BufferedImage out = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        Graphics2D graphics = out.createGraphics();
        graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
        graphics.drawImage(image, 0, 0, width, height, null);
        graphics.dispose();
        return out;
    }

    private static InvalidPhotoException invalidPhoto() {
        return new InvalidPhotoException("Choose a valid photo of a plant.");
    }

    /** The photo is not an image this service accepts; the message is shown to the grower. */
    static final class InvalidPhotoException extends Exception {
        InvalidPhotoException(String message) {
            super(message);
        }
    }

    private OrtSession model() throws OrtException, IOException {
        OrtSession current = session;
        if (current != null) return current;
        synchronized (this) {
            if (session == null) {
                environment = OrtEnvironment.getEnvironment();
                try (var options = new OrtSession.SessionOptions();
                     InputStream model = VisionManager.class.getResourceAsStream(MODEL)) {
                    if (model == null) throw new IOException("Bundled vision model is missing");
                    session = environment.createSession(model.readAllBytes(), options);
                }
            }
            return session;
        }
    }

    @PreDestroy
    void close() {
        OrtSession current = session;
        session = null;
        if (current == null) return;
        try {
            current.close();
        } catch (OrtException e) {
            LOG.log(Level.WARNING, "Could not close the vision model", e);
        }
    }
}
