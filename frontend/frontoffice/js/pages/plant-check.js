import { api } from '../api.js';
import { currentSite } from '../state.js';
import { h, emptyState, errorBox, pageHead, panel, fill, dialog } from '../ui.js';

function jpegData(file) {
  return new Promise(async (resolve, reject) => {
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      canvas.toBlob((blob) => {
        if (!blob) return reject(new Error('This photo could not be prepared. Please try another one.'));
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(new Error('This photo could not be read.'));
        reader.readAsDataURL(blob);
      }, 'image/jpeg', 0.86);
    } catch {
      reject(new Error('This photo format is not supported. Please choose a JPG or PNG photo.'));
    }
  });
}

export async function render(view) {
  const site = currentSite();
  if (!site) {
    fill(view, emptyState('No greenhouse yet', 'Choose a greenhouse before checking a plant.'));
    return;
  }

  let selectedFile = null;
  let previewUrl = null;
  let busy = false;
  let cameraStream = null;
  const preview = h('img', { class: 'plant-check-preview', alt: 'Selected plant photo', hidden: true });
  const result = h('div', { 'aria-live': 'polite' });
  const status = h('p', { class: 'muted plant-check-status', role: 'status' });
  const analyze = h('button', { class: 'btn btn-primary', type: 'submit', disabled: true }, 'Analyze photo');
  const cameraFallback = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
  const gallery = h('input', { type: 'file', accept: 'image/*', hidden: true });

  function choose(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      fill(result, errorBox(new Error('Choose an image file.')));
      return;
    }
    selectedFile = file;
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

  async function openCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      cameraFallback.click();
      return;
    }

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
      }, 'Rotate camera');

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
          onclick: () => {
            if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
              fill(cameraStatus, 'Wait for the camera preview.');
              return;
            }
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const context = canvas.getContext('2d');
            if (facingMode === 'user') {
              context.translate(canvas.width, 0);
              context.scale(-1, 1);
            }
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
            canvas.toBlob((blob) => {
              if (!blob) {
                fill(cameraStatus, 'This photo could not be captured.');
                return;
              }
              choose(new File([blob], 'camera.jpg', { type: 'image/jpeg' }));
              captureDialog.close();
            }, 'image/jpeg', 0.86);
          },
        }, 'Capture'),
      ]);
      captureDialog.el.addEventListener('close', stopCamera, { once: true });
    } catch (error) {
      stopCamera();
      cameraFallback.click();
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
        const image = await jpegData(selectedFile);
        const prediction = await api.post('/vision/predict', { siteId: site.id, image });
        const healthy = prediction.label === 'Healthy';
        const title = healthy ? 'No bacterial spot detected' : 'Possible bacterial spot detected';
        fill(result, h('div', { class: `plant-check-result${healthy ? '' : ' suspected'}` },
          h('h3', {}, title),
          h('p', {}, `Model confidence: ${Math.round(prediction.confidence * 100)}%`)));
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
