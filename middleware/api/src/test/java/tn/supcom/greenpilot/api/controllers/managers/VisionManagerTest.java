package tn.supcom.greenpilot.api.controllers.managers;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import tn.supcom.greenpilot.api.boundaries.dto.VisionPrediction;

import javax.imageio.ImageIO;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.Arrays;
import java.util.List;
import java.util.zip.CRC32;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class VisionManagerTest {

    private static final VisionManager VISION = new VisionManager();
    private static final int PLANE = VisionManager.SIZE * VisionManager.SIZE;

    @AfterAll
    static void closeModel() {
        VISION.close();
    }

    @Test
    void wideImageIsCentreCroppedNotStretched() {
        // 3:1 image: red | green | blue thirds. A centre crop keeps only the green third.
        BufferedImage image = new BufferedImage(672, 224, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = image.createGraphics();
        g.setColor(Color.RED);
        g.fillRect(0, 0, 224, 224);
        g.setColor(Color.GREEN);
        g.fillRect(224, 0, 224, 224);
        g.setColor(Color.BLUE);
        g.fillRect(448, 0, 224, 224);
        g.dispose();

        float[] input = VisionManager.toTensor(image);

        assertEquals(3 * PLANE, input.length);
        for (int x : new int[]{2, 112, 221}) {
            int pixel = 112 * VisionManager.SIZE + x;
            assertEquals(0f, input[pixel], 0.05f, "red at x=" + x);
            assertEquals(1f, input[PLANE + pixel], 0.05f, "green at x=" + x);
            assertEquals(0f, input[2 * PLANE + pixel], 0.05f, "blue at x=" + x);
        }
    }

    @Test
    void channelsAreRgbPlanesScaledToOne() {
        BufferedImage image = new BufferedImage(300, 300, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = image.createGraphics();
        g.setColor(new Color(255, 128, 0));
        g.fillRect(0, 0, 300, 300);
        g.dispose();

        float[] input = VisionManager.toTensor(image);

        assertEquals(1f, input[0], 0.01f);
        assertEquals(128 / 255f, input[PLANE], 0.01f);
        assertEquals(0f, input[2 * PLANE], 0.01f);
    }

    @Test
    void hugeDeclaredSizeIsRejectedBeforeDecoding() throws IOException {
        byte[] bomb = pngDeclaring(png(32, 32), 60_000, 60_000);
        assertThrows(VisionManager.InvalidPhotoException.class, () -> VisionManager.decode(bomb));
    }

    @Test
    void tinyOrUnreadableImagesAreRejected() throws IOException {
        byte[] tiny = png(8, 8);
        assertThrows(VisionManager.InvalidPhotoException.class, () -> VisionManager.decode(tiny));
        byte[] garbage = "not an image".getBytes();
        assertThrows(VisionManager.InvalidPhotoException.class, () -> VisionManager.decode(garbage));
    }

    @Test
    void largePhotoIsSubsampledWhileDecoding() throws Exception {
        BufferedImage decoded = VisionManager.decode(png(5_000, 100));
        assertTrue(decoded.getWidth() <= 2 * VisionManager.DECODE_SIDE, "width " + decoded.getWidth());
    }

    @Test
    void bundledModelReturnsAKnownLabelAndAProbability() throws IOException {
        VisionPrediction prediction = VISION.predict(png(320, 240));
        assertTrue(List.of(VisionManager.LABELS).contains(prediction.label()), prediction.label());
        assertTrue(prediction.confidence() >= 0.5f && prediction.confidence() <= 1f,
                "softmax top-1 of two classes: " + prediction.confidence());
    }

    private static byte[] png(int width, int height) throws IOException {
        BufferedImage image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = image.createGraphics();
        g.setColor(new Color(60, 140, 50));
        g.fillRect(0, 0, width, height);
        g.dispose();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(image, "png", out);
        return out.toByteArray();
    }

    /** Rewrites the IHDR width and height (and its CRC) of a real PNG: a tiny file claiming a huge image. */
    private static byte[] pngDeclaring(byte[] png, int width, int height) {
        byte[] out = Arrays.copyOf(png, png.length);
        ByteBuffer buffer = ByteBuffer.wrap(out);
        buffer.putInt(16, width);   // 8 signature + 4 length + 4 "IHDR"
        buffer.putInt(20, height);
        CRC32 crc = new CRC32();
        crc.update(out, 12, 4 + 13); // chunk type + 13 data bytes
        buffer.putInt(29, (int) crc.getValue());
        return out;
    }
}
