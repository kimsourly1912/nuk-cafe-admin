import type { LegalDocument } from './legal'

/** The Privacy text, `/privacy`. It says what the app does: a change to what is kept or shared changes it too. */
export const PRIVACY: LegalDocument = {
  title: 'Privacy',
  updated: 'January 2, 2027',
  sections: [
    {
      heading: '1. In short',
      blocks: [
        { type: 'text', text: 'We keep what we need to run your orders and protect your account. We don’t sell your data, and we don’t show adverts from other companies.' },
      ],
    },
    {
      heading: '2. What we keep',
      blocks: [
        {
          type: 'table',
          head: ['Who', 'What we keep'],
          rows: [
            ['Guests', 'The name you type for the order, your orders and notes, a cookie that lets this browser see its orders, and the device type and IP address, to protect the service'],
            ['Customers with an account', 'Your name, email, password in a form we can’t read, your orders and notes, a member code for each cafe, and your stamps and free drinks where the cafe has a stamp card'],
            ['Cafe owners and staff', 'The same account details, your role and branch, and a record of important actions, like a refund or a changed price'],
            ['People who ask for a cafe', 'The cafe’s name and address on Angder, a phone number, your note, and our own notes about the cafe'],
            ['Everyone who signs in', 'The device type, IP address and sign-in time, to protect the account'],
          ],
        },
        { type: 'text', text: 'If you choose Continue with Google, Google tells us your name and email address. We use them only for your account and the orders you place. We don’t get your Google password, and we don’t keep your Google photo.' },
        { type: 'text', text: 'We never ask for a card number, and we don’t keep one.' },
      ],
    },
    {
      heading: '3. Why we use it',
      blocks: [
        {
          type: 'list',
          items: [
            'To take your order, show it to the cafe and tell you when it’s ready.',
            'To sign you in, send account emails, and stop misuse and attacks.',
            'To give the cafe its own sales reports.',
            'To find and fix problems.',
          ],
        },
      ],
    },
    {
      heading: '4. Who can see it',
      blocks: [
        {
          type: 'list',
          items: [
            { label: 'The cafe you order from:', text: 'its staff see your name, order and notes. Another cafe can’t see them.' },
            { label: 'Our team:', text: 'we see accounts and cafes to run the service. We can look inside a cafe only when its owner allows support.' },
            { label: 'Companies that help us run Angder:', text: 'Cloudflare stores the data, sends our emails, checks that visitors are human and counts page visits. Sentry receives technical error reports, without names or orders.' },
            { label: 'Telegram:', text: 'a cafe can choose to get order alerts there, which can hold your name, order and notes. If you ask for a message when your order is ready, we use your Telegram chat only for that message.' },
            { label: 'Bakong:', text: 'when a cafe turns on payment checks, we ask Bakong whether a KHQR payment has arrived.' },
            { label: 'Password check:', text: 'to refuse leaked passwords, we send a small part of a scrambled password to the Have I Been Pwned service. It can’t tell your password from it.' },
            { label: 'The authorities:', text: 'only when the law requires it.' },
          ],
        },
        { type: 'text', text: 'These companies may store or handle data outside Cambodia. Our main database is in Singapore.' },
      ],
    },
    {
      heading: '5. How long we keep it',
      blocks: [
        {
          type: 'table',
          head: ['Data', 'How long'],
          rows: [
            ['Orders and payments', '5 years, for the cafe’s records'],
            ['A guest’s name and sign-in', 'Removed after 90 days without use. The order stays, without the name'],
            ['Your account', 'Until you delete it'],
            ['Your stamps and free drinks', 'They don’t expire. They are lost when you delete your account; a count without your name stays for the cafe’s records'],
            ['Telegram alert records', '90 days in Angder. The messages already sent stay in the cafe’s Telegram'],
            ['Backups of our database', 'About a month for nightly copies and about one year for monthly copies'],
            ['Backups of menu photos', 'About two months'],
          ],
        },
      ],
    },
    {
      heading: '6. Your choices',
      blocks: [
        {
          type: 'list',
          items: [
            { label: 'Delete your account:', text: 'use the account menu. Your name, email and sign-ins are removed, and your stamps and free drinks are lost. Orders stay without your name, and copies in backups disappear when those backups end.' },
            { label: 'See or correct your data:', contact: 'write to', after: 'We answer within 30 days.' },
            { label: 'Notes on an order:', text: 'a note stays with its order, so please don’t write private details in it.' },
          ],
        },
      ],
    },
    {
      heading: '7. Cookies',
      blocks: [
        { type: 'text', text: 'We use only the cookies that the service needs, for example to keep you signed in and to remember a guest’s orders. Your browser also keeps your cart and unfinished forms on your own device. Our visit counter doesn’t use cookies to follow you.' },
      ],
    },
    {
      heading: '8. Security',
      blocks: [
        { type: 'text', text: 'Data is encrypted on its way to us. Backups of our database are encrypted with a key that only we hold. Backups of menu photos are kept in private storage, but they aren’t encrypted with that key. Staff see only their own cafe. No system is perfect, so if a leak puts you at risk, we tell you and explain what to do.' },
      ],
    },
    {
      heading: '9. Children and changes',
      blocks: [
        { type: 'text', text: 'Angder isn’t made for children under 13. If we change this page in an important way, we show the new date here and contact the cafe owners.' },
      ],
    },
  ],
}
