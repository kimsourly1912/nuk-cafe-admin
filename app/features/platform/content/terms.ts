import type { LegalDocument } from './legal'

/** The Terms of use, `/terms`. */
export const TERMS: LegalDocument = {
  title: 'Terms of use',
  updated: 'December 31, 2026',
  sections: [
    {
      heading: '1. Who we are',
      blocks: [
        {
          type: 'text',
          text: {
            text: 'Angder is an online menu and ordering service for cafes in Cambodia. In these terms, “we” means Angder, the team that runs the service.',
            contact: 'You can write to us at',
          },
        },
        { type: 'text', text: 'By using Angder, you agree to these terms. If you don’t agree, please don’t use it.' },
      ],
    },
    {
      heading: '2. What Angder does',
      blocks: [
        { type: 'text', text: 'Angder gives a cafe an online menu, ordering, a counter screen and reports. The cafe makes and sells the food and drinks. Angder doesn’t, and it isn’t a party to your order.' },
      ],
    },
    {
      heading: '3. If you order from a cafe',
      blocks: [
        {
          type: 'list',
          items: [
            'The cafe sets its menu, prices, opening hours and payment methods.',
            'You pay the cafe directly, in cash or by KHQR to the cafe’s own account. Angder never holds your money.',
            'An order that isn’t paid within 30 minutes is cancelled automatically.',
            'Ask the cafe about a wrong order, a refund or an allergy. The cafe decides on refunds and returns the money.',
            'Order only what you plan to collect. Cafes and Angder may limit orders to stop misuse.',
            'If you are under 18, please ask a parent or guardian before you order.',
          ],
        },
      ],
    },
    {
      heading: '4. Your account',
      blocks: [
        {
          type: 'list',
          items: [
            'You can order as a guest or with an account.',
            'Give a real email address, keep your password secret, and tell us if someone else uses your account.',
            'You can delete your account in the account menu. If you work at a cafe, the owner removes your access first. If you have an order in progress, finish it first.',
          ],
        },
      ],
    },
    {
      heading: '5. If you run a cafe',
      blocks: [
        {
          type: 'list',
          items: [
            'You are responsible for your menu, prices, photos, taxes, licences, food safety and staff.',
            'Use only photos and names that you have the right to use. You keep your rights to them, and you let us show them so that the service can work.',
            'Use customer details only to serve their orders. Don’t sell them or send adverts that they didn’t agree to.',
            'Check each payment in your own bank app before you hand over an order.',
            'Give each staff member their own account, and remove it when they leave.',
          ],
        },
      ],
    },
    {
      heading: '6. Plans and payment for cafes',
      blocks: [
        {
          type: 'list',
          items: [
            'The Free plan costs nothing. The prices and limits of the paid plans are on our home page.',
            'You ask for a paid plan by contacting us, and we turn it on after you pay. Nothing is charged automatically.',
            'A paid plan runs until its last paid day, and then for 7 more days. After that, the Free plan’s limits apply.',
            'When a plan ends, we don’t delete your data. Extra branches and staff are locked until you renew.',
            'You can stop at any time by not renewing. We don’t refund a month that has started, unless the service didn’t work because of us.',
            'We tell you at least 30 days before we raise the price of a plan you pay for.',
          ],
        },
      ],
    },
    {
      heading: '7. What isn’t allowed',
      blocks: [
        {
          type: 'list',
          items: [
            'Breaking the law, or selling something illegal.',
            'Fake orders, fake payments, or pretending to be someone else.',
            'Trying to break in, overload the service, or see another person’s data.',
          ],
        },
        { type: 'text', text: 'We may pause or close an account or a cafe that does this. When we can, we tell you why first.' },
      ],
    },
    {
      heading: '8. If something goes wrong',
      blocks: [
        { type: 'text', text: 'We work to keep Angder running and your data safe, but we can’t promise that it never stops or never has a mistake. As far as the law allows, we aren’t responsible for lost sales or for what a cafe or customer does. For a cafe on a paid plan, the most we owe is what it paid us in the last 3 months. Nothing here removes rights that the law gives you.' },
      ],
    },
    {
      heading: '9. Changes and law',
      blocks: [
        { type: 'text', text: 'We may update these terms. We show the new date here, and we contact cafe owners before an important change. The laws of the Kingdom of Cambodia apply.' },
      ],
    },
  ],
}
