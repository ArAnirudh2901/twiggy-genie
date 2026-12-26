export const overBudget = (total: number, budget: number) => `Total ₹${total} is over this user's usual budget of ₹${budget}.`
export const askTwice = (total: number, limit: number) => `Total ₹${total} is above ₹${limit}, so the user must confirm twice.`
export const undeclared = (what: string[]) => `Restaurants do not declare ${what.join(', ')}. The user should check with the restaurant.`

const rupees = (n: string) => `₹${Number(n).toLocaleString('en-IN')}`
/** Cart notes are written for an AI client. This is the same note for the person who reads the screen. */
export const forPerson = (note: string) => note
  .replace(/^Total ₹(\d+) is over this user's usual budget of ₹(\d+)\.$/, (_, t, b) => `${rupees(t)} is over your usual budget of ${rupees(b)}.`)
  .replace(/^Total ₹(\d+) is above ₹(\d+), so the user must confirm twice\.$/, (_, _t, l) => `The menu price is above ${rupees(l)}, so you will be asked twice.`)
  .replace(/The user should check with the restaurant\.$/, 'Please check with the restaurant.')
