// Public API of the plan feature (the cafe's own plan, D328): what the app shell needs. Its page is
// rendered by its route file. What any screen uses to fade or explain is shared: `usePlan`,
// `usePlanWindow`, `useCafePlan` and `<PlanButton>`.
export { planNavigation } from './navigation'
export { default as PlanReminderBar } from './components/PlanReminderBar.vue'
export { planReminder } from './utils/plan-text'
