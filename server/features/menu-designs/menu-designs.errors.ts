import { MAX_MENU_DESIGNS } from '#shared/contracts/menu-designs'
import { apiError, notFound, versionConflict } from '#server/utils/errors'

export const MenuDesignErrorCodes = {
  DESIGN_LIMIT: 'DESIGN_LIMIT',
  DESIGN_TARGET_NOT_AVAILABLE: 'DESIGN_TARGET_NOT_AVAILABLE',
} as const

export const designNotFound = () => notFound('This design')

export const designChanged = () => versionConflict('This design')

export const designLimit = () =>
  apiError(409, MenuDesignErrorCodes.DESIGN_LIMIT, `A cafe can keep ${MAX_MENU_DESIGNS} designs. Delete one you no longer need.`)

/** An item or category that isn't this cafe's (or was deleted before it was ever saved here). */
export const designMenuNotAvailable = (path: string) =>
  apiError(422, MenuDesignErrorCodes.DESIGN_TARGET_NOT_AVAILABLE, 'The design shows something that isn\'t in this cafe\'s menu. Remove it and save again.', {
    fieldErrors: { [path]: ['Not in this cafe\'s menu'] },
  })

export const designBranchNotAvailable = () =>
  apiError(422, MenuDesignErrorCodes.DESIGN_TARGET_NOT_AVAILABLE, 'The branch you chose doesn\'t exist or is archived.', {
    fieldErrors: { branchId: ['Choose an active branch'] },
  })
