// Public API of the stamp card (D348). Orders put its statements in their own batches; it knows nothing of theirs.
export { getCustomerStampCard, getStampCard, getStampOffer, stampBasis, updateStampCard } from './stamps.service'
export type { StampBasis } from './stamps.service'
export { freeDrinkGone, StampErrorCodes } from './stamps.errors'
export { freeDrinkOff, stampsOf } from './stamps.rules'
export type { StampLine, StampProgram } from './stamps.rules'
export { earnStatements, eraseStatements as eraseStampsStatements, hasFreeDrink, releaseStatements, reserveStatements, takeBackStatements, useStatements } from './stamps.repository'
