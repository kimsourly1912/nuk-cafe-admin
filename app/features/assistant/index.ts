// Public API of the AI assistant (phase 9, D107, D109): the admin shell renders the Ask button and,
// once first opened, the panel (`useAssistant().panel`). The panel is never exported here: its file
// carries the AI SDK (`ai`, `@ai-sdk/vue`, zod: about 58 kB gzip, D254), which no admin page needs
// before it renders. Only this feature talks to /api/admin/assistant.
export { useAssistant } from './composables/useAssistant'
