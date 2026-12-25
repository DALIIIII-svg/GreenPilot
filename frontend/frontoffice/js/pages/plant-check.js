import { api } from '../api.js';
import { currentSite } from '../state.js';
import { h, emptyState, errorBox, pageHead, panel, fill, dialog } from '../ui.js';

const MAX_SIDE = 1280;
const JPEG_QUALITY = 0.86;
// Below this, the two-class model is guessing: say so instead of showing a verdict.
const MIN_CONFIDENCE = 0.7;

/** Draws a source (image bitmap or video frame) into a JPEG no larger than MAX_SIDE. */
function toJpeg(source, width, height, mirror = false) {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (mirror) {
    context.translate(canvas.width, 0);
    context.scale(-1, 1);
  }
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob(
    (blob) => (blob ? resolve(blob) : reject(new Error('This photo could not be prepared. Please try another one.'))),
    'image/jpeg', JPEG_QUALITY));
}

function base64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('This photo could not be read.'));
    reader.readAsDataURL(blob);
  });
}

/** Camera captures are already small JPEGs; gallery photos are re-encoded (this also applies EXIF rotation). */
async function jpegData(file, prepared) {
  if (prepared) return base64(file);
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('This photo format is not supported. Please choose a JPG or PNG photo.');
  }
  try {
    return await base64(await toJpeg(bitmap, bitmap.width, bitmap.height));
  } finally {
    bitmap.close();
  }
}

export async function render(view) {
  const site = currentSite();
  if (!site) {
    fill(view, emptyState('No greenhouse yet', 'Choose a greenhouse before checking a plant.'));
    return;
  }

  let selectedFile = null;
  let selectedPrepared = false;
  let previewUrl = null;
  let busy = false;
  let cameraStream = null;
  const preview = h('img', { class: 'plant-check-preview', alt: 'Selected plant photo', hidden: true });
  const result = h('div', { 'aria-live': 'polite' });
  const status = h('p', { class: 'muted plant-check-status', role: 'status' });
  const analyze = h('button', { class: 'btn btn-primary', type: 'submit', disabled: true }, 'Analyze photo');
  const cameraFallback = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
  const gallery = h('input', { type: 'file', accept: 'image/*', hidden: true });

  function choose(file, prepared = false) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      fill(result, errorBox(new Error('Choose an image file.')));
      return;
    }
    selectedFile = file;
    selectedPrepared = prepared;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    preview.src = previewUrl;
    preview.hidden = false;
    analyze.disabled = false;
    fill(result);
    status.textContent = '';
  }
  cameraFallback.addEventListener('change', () => choose(cameraFallback.files?.[0]));
  gallery.addEventListener('change', () => choose(gallery.files?.[0]));

  function cameraUnavailable(error) {
    const denied = error?.name === 'NotAllowedError' || error?.name === 'SecurityError';
    fill(result, h('div', { class: 'alert' },
      h('p', {}, denied
        ? 'Camera access was refused. Allow the camera for this site in your browser settings, or use your phone\'s camera app.'
        : 'The camera could not be started here. You can use your phone\'s camera app instead.'),
      h('div', { class: 'plant-check-actions' },
        // A real tap: browsers block file pickers opened by script after a delay.
        h('button', { class: 'btn', type: 'button', onclick: () => cameraFallback.click() }, 'Open the camera app'),
        h('button', { class: 'btn', type: 'button', onclick: () => gallery.click() }, 'Choose from gallery'))));
  }

  async function openCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      cameraFallback.click(); // still inside the tap that called us
      return;
    }
    fill(result);

    const video = h('video', {
      class: 'plant-check-camera',
      autoplay: true,
      muted: true,
      playsinline: true,
    });
    const cameraStatus = h('p', { class: 'muted' }, 'Starting camera…');
    let facingMode = 'environment';
    let cameraDevices = [];

    let captureDialog;
    const stopCamera = () => {
      cameraStream?.getTracks().forEach((track) => track.stop());
      cameraStream = null;
      video.srcObject = null;
    };

    const startCamera = async (preferredMode = facingMode) => {
      stopCamera();
      cameraStatus.textContent = 'Starting camera…';
      const match = cameraDevices.find((device) => {
        const label = device.label.toLowerCase();
        return preferredMode === 'user'
          ? label.includes('front') || label.includes('user')
          : label.includes('back') || label.includes('rear') || label.includes('environment');
      });
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: match
          ? { deviceId: { exact: match.deviceId } }
          : { facingMode: { ideal: preferredMode } },
        audio: false,
      });
      facingMode = preferredMode;
      video.srcObject = cameraStream;
      video.style.transform = preferredMode === 'user' ? 'scaleX(-1)' : '';
      await video.play();
      cameraStatus.textContent = 'Keep one leaf close to the camera.';
      return true;
    };

    try {
      await startCamera('environment');
      const devices = await navigator.mediaDevices.enumerateDevices();
      cameraDevices = devices.filter((device) => device.kind === 'videoinput');
      const switchCamera = h('button', {
        class: 'btn',
        type: 'button',
        hidden: cameraDevices.length < 2,
        onclick: async () => {
          const nextMode = facingMode === 'environment' ? 'user' : 'environment';
          try {
            await startCamera(nextMode);
            cameraStatus.textContent = nextMode === 'environment'
              ? 'Rear camera active.'
              : 'Front camera active.';
          } catch {
            cameraStatus.textContent = 'This camera could not be opened. Try the other camera.';
          }
        },
      }, 'Switch camera');

      captureDialog = dialog('Take a photo', h('div', { class: 'plant-check-camera-wrap' }, video, cameraStatus), [
        switchCamera,
        h('button', {
          class: 'btn',
          type: 'button',
          onclick: () => captureDialog.close(),
        }, 'Cancel'),
        h('button', {
          class: 'btn btn-primary',
          type: 'button',
          onclick: async () => {
            if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
              fill(cameraStatus, 'Wait for the camera preview.');
              return;
            }
            try {
              const blob = await toJpeg(video, video.videoWidth, video.videoHeight, facingMode === 'user');
              choose(new File([blob], 'camera.jpg', { type: 'image/jpeg' }), true);
              captureDialog.close();
            } catch {
              fill(cameraStatus, 'This photo could not be captured.');
            }
          },
        }, 'Capture'),
      ]);
      captureDialog.el.addEventListener('close', stopCamera, { once: true });
    } catch (error) {
      stopCamera();
      captureDialog?.close();
      cameraUnavailable(error);
    }
  }

  const form = h('form', {
    class: 'stack',
    onsubmit: async (event) => {
      event.preventDefault();
      if (!selectedFile || busy) return;
      busy = true;
      analyze.disabled = true;
      status.textContent = 'Analyzing your photo…';
      fill(result);
      try {
        const image = await jpegData(selectedFile, selectedPrepared);
        const prediction = await api.post('/vision/predict', { siteId: site.id, image });
        const confidence = `Model confidence: ${Math.round(prediction.confidence * 100)}%`;
        if (prediction.confidence < MIN_CONFIDENCE) {
          fill(result, h('div', { class: 'plant-check-result uncertain' },
            h('h3', {}, 'Uncertain result'),
            h('p', {}, 'The model cannot tell from this photo. Retake it with one leaf filling the frame, in good light.'),
            h('p', { class: 'small' }, confidence)));
        } else {
          const healthy = prediction.label === 'Healthy';
          fill(result, h('div', { class: `plant-check-result${healthy ? '' : ' suspected'}` },
            h('h3', {}, healthy ? 'No bacterial spot detected' : 'Possible bacterial spot detected'),
            h('p', {}, confidence)));
        }
        status.textContent = '';
      } catch (error) {
        status.textContent = '';
        fill(result, errorBox(error));
      } finally {
        busy = false;
        analyze.disabled = !selectedFile;
      }
    },
  },
  h('div', { class: 'plant-check-actions' },
    h('button', { class: 'btn', type: 'button', onclick: openCamera }, 'Take a photo'),
    h('button', { class: 'btn', type: 'button', onclick: () => gallery.click() }, 'Choose from gallery')),
  cameraFallback, gallery,
  preview,
  h('p', { class: 'muted small' }, 'For bell pepper leaves. Keep one leaf close to the camera. Your photo is analyzed and is not saved.'),
  analyze,
  status,
  result);

  fill(view,
    pageHead('Plant health', `Check a leaf at ${site.name}`),
    h('div', { class: 'plant-check' }, panel('Photo check', form,
      h('p', { class: 'muted small' }, 'The result is an estimate from the trained model, not a plant health diagnosis.'))));

  return () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    cameraStream?.getTracks().forEach((track) => track.stop());
  };
}
