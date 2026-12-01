const sharp = require('sharp');
const { MediaInputError, validateImage } = require('./cloudinary-media');

const MAX_IMAGE_PIXELS = 16_000_000;

async function validateMuralImage(dataUri, maxBytes) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new RangeError('Limite de tamanho da imagem do mural inválido.');
  }
  const normalized = validateImage(dataUri, maxBytes);
  const bytes = Buffer.from(normalized.slice(normalized.indexOf(',') + 1), 'base64');

  try {
    // Ler só os metadados aceitaria arquivos truncados com um cabeçalho válido.
    await sharp(bytes, { failOn: 'warning', limitInputPixels: MAX_IMAGE_PIXELS, animated: true })
      .timeout({ seconds: 5 })
      .stats();
  } catch {
    throw new MediaInputError('Não foi possível decodificar a imagem do mural.');
  }

  return normalized;
}

module.exports = { validateMuralImage };
