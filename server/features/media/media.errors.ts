import { IMAGE_MAX_BYTES, IMAGE_MAX_PIXELS, IMAGE_MAX_SIDE } from '#shared/contracts/media'
import { apiError, ErrorCodes, notFound } from '#server/utils/errors'

export const MediaErrorCodes = {
  MEDIA_NOT_AVAILABLE: 'MEDIA_NOT_AVAILABLE',
} as const

export const unsupportedImage = () =>
  apiError(415, ErrorCodes.UNSUPPORTED_MEDIA, 'Use a JPEG, PNG or WebP image.', { fieldErrors: { file: ['Use a JPEG, PNG or WebP image'] } })

export const imageTooLarge = () =>
  apiError(413, ErrorCodes.PAYLOAD_TOO_LARGE, `The image is larger than ${IMAGE_MAX_BYTES / 1024 / 1024} MB.`, { fieldErrors: { file: [`At most ${IMAGE_MAX_BYTES / 1024 / 1024} MB`] } })

/** The header doesn't say how large the image is: a damaged file, or not really an image. */
export const unreadableImage = () =>
  apiError(400, ErrorCodes.VALIDATION_FAILED, 'This image can\'t be read. Try another one, or save it again as JPEG or PNG.', { fieldErrors: { file: ['Not a readable image'] } })

export const imageTooManyPixels = () =>
  apiError(400, ErrorCodes.VALIDATION_FAILED, `This image has too many pixels. Use one of at most ${IMAGE_MAX_SIDE.toLocaleString('en-US')} px on each side and ${IMAGE_MAX_PIXELS / 1_000_000} megapixels.`, { fieldErrors: { file: ['Too many pixels'] } })

export const noFile = () =>
  apiError(400, ErrorCodes.VALIDATION_FAILED, 'Choose an image to upload.', { fieldErrors: { file: ['Required'] } })

/**
 * The asset a record wants to use doesn't exist, is already used, or was cleaned up (uploads
 * unused for 24 hours are deleted). The feature attaching it throws this with its own field name.
 */
export const mediaNotAvailable = (field = 'imageId') =>
  apiError(422, MediaErrorCodes.MEDIA_NOT_AVAILABLE, 'This image is no longer available. Upload it again.', { fieldErrors: { [field]: ['Upload the image again'] } })

/** The photo editor's upload (D158) has a missing or wrong file: the app made it wrong, so say which. */
export const photoRefused = (part: string, problem: string) =>
  apiError(400, ErrorCodes.VALIDATION_FAILED, 'This photo couldn\'t be saved. Try again, or choose another photo.', { fieldErrors: { [part]: [problem] } })

/** A poster's small copy (D310) that isn't one: the app made it wrong, and sends none when it can't make it. */
export const smallCopyRefused = (problem: string) =>
  apiError(400, ErrorCodes.VALIDATION_FAILED, 'This image couldn\'t be saved. Try again, or choose another one.', { fieldErrors: { small: [problem] } })

export const photoNotFound = () => notFound('This photo')
