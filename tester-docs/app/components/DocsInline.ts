import { ProseCode } from '#components'

/**
 * A term's sentence with its `code` parts shown as code (D303). Text only, never HTML. A render
 * function, so no whitespace slips in around the code (a template's line breaks would add some).
 */
export default defineComponent({
  name: 'DocsInline',
  props: { text: { type: String, required: true } },
  setup(props) {
    return () => inlineParts(props.text).map(part => (part.code ? h(ProseCode, () => part.text) : part.text))
  },
})
