import { versionConflict } from '#server/utils/errors'

export const planChanged = () => versionConflict('This cafe\'s plan')
