export interface Kept { name: string; where: 'cookie' | 'browser' | 'tab'; why: string; until: string; optional?: true }
/** Everything the site puts into a browser. The cookie page shows this list, and a test fails when the code uses a name that is missing here. */
export const KEPT: readonly Kept[] = [
  { name: '__Host-twiggy_session', where: 'cookie', why: 'Keeps you logged in. Scripts cannot read it.', until: '30 days with an account. Without one, until you close the browser.' },
  { name: 'twiggy_google_new', where: 'cookie', why: 'Holds your name and email from Google while you give your food rules. It is encrypted.', until: 'Up to 20 minutes.' },
  { name: 'twiggy', where: 'browser', why: 'A secret key that cannot be copied out. It makes a stolen login cookie useless in another browser.', until: 'Until you erase it.' },
  { name: 'twiggy-known', where: 'browser', why: 'Remembers that you have a login or an open visit here, so the first page can greet you.', until: 'Until you log out.' },
  { name: 'twiggy-tell', where: 'browser', why: 'Remembers that you turned on order notifications.', until: 'Until you turn them off or log out.' },
  { name: 'twiggy-ref', where: 'browser', why: 'The code of the friend whose invitation you opened.', until: 'Until it is used.' },
  { name: 'twiggy-friend', where: 'browser', why: 'Tells your dishes from other people’s in a group order you joined.', until: 'Until you erase it.' },
  { name: 'twiggy-choice', where: 'browser', why: 'Your answer to the question about cookies.', until: 'Until you erase it.' },
  { name: 'twiggy-city', where: 'browser', why: 'The city you picked, for your next visit. Without your yes it stays only in the tab.', until: 'Until you change your answer.', optional: true },
  { name: 'twiggy-no-spot', where: 'browser', why: 'That you said no to sharing your location, so you are not asked again. Without your yes it stays only in the tab.', until: 'Until you share it or change your answer.', optional: true },
  { name: 'twiggy-chat', where: 'tab', why: 'Which chat is open.', until: 'Until you close the tab.' },
  { name: 'twiggy-incognito', where: 'tab', why: 'Which chat is incognito, so that logging out erases it.', until: 'Until the chat ends.' },
  { name: 'twiggy-first', where: 'tab', why: 'What you typed on the first page, to hand it to Genie.', until: 'Until Genie reads it.' },
  { name: 'twiggy-want', where: 'tab', why: 'The dish you picked before you signed up.', until: 'Until it is in your tiffin.' },
  { name: 'twiggy-bill', where: 'tab', why: 'That you were on the way to your bill when you logged in.', until: 'Until the bill opens.' },
  { name: 'twiggy-from', where: 'tab', why: 'The page to return to after Google login.', until: 'Until you are back.' },
  { name: 'twiggy-welcome', where: 'tab', why: 'That you closed the greeting on the first page.', until: 'Until you close the tab.' },
]
