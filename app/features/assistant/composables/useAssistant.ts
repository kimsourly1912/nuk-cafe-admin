import type { Component } from 'vue'

/**
 * The panel once its file has arrived; the shell mounts it from then on. Outside the composable
 * because `open` outlives a layout change (Change password and back): the panel must too.
 */
const panel = shallowRef<Component>()

/**
 * The assistant in the admin shell (step 9.1, D109): whether it exists here (its status route
 * answers 404 where it is switched off or has no AI key, so the Ask button stays hidden), whether its panel is open, and
 * the panel itself, whose file (the AI SDK) is loaded only when it's first opened (D254, D313).
 */
export function useAssistant() {
  const status = useApiQuery('assistant:status', request => apiClient.admin.assistant.status(undefined, request))
  const enabled = computed(() => Boolean(status.data.value))
  const open = useState('assistant-panel:open', () => false)
  const withPanel = useDialogFile(() => import('../components/AssistantPanel.vue'), 'Could not open the assistant')

  function toggle() {
    if (!enabled.value) return
    if (open.value) {
      open.value = false
      return
    }
    void withPanel((component) => {
      panel.value = component
      open.value = true
    })
  }

  return { status, enabled, open, panel: readonly(panel), toggle }
}
