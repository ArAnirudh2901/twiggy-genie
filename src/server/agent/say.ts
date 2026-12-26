import type { OptionCard } from '@/domain/events'
import { CANCEL_S } from '@/domain/lifecycle'
import type { CartView } from '../commerce'

const list = (c: CartView) => c.items.map(i => `${i.quantity} × ${i.name}`).join(', ')
const rs = (n: number) => `₹${n.toLocaleString('en-IN')}`
export type Text = (h: boolean) => string
const t = (en: string, hi: string): Text => h => (h ? hi : en)
const and = (all: string[], word: string) => (all.length > 1 ? `${all.slice(0, -1).join(', ')} ${word} ${all.at(-1)}` : (all[0] ?? ''))
export const FACTS = ['price', 'spice', 'allergens', 'time', 'rating', 'diet'] as const
export const HELP = ['how_to_order', 'cancel', 'track', 'offers', 'food_rules', 'address', 'incognito', 'friends', 'real_delivery', 'account'] as const
const SPICE = [['not spicy', 'teekha nahi'], ['very mild', 'bahut kam teekha'], ['mild', 'kam teekha'], ['medium spicy', 'thoda teekha'], ['hot', 'teekha'], ['very hot', 'bahut teekha']] as const
const DIET = { veg: ['vegetarian', 'veg'], egg: ['contains egg', 'egg hai'], nonveg: ['contains meat or fish', 'non-veg'] } as const
const FACT: Record<(typeof FACTS)[number], (d: OptionCard) => Text> = {
  price: d => () => rs(d.price), spice: d => h => SPICE[Math.min(5, Math.max(0, Math.round(d.spice_level)))]![h ? 1 : 0], diet: d => h => DIET[d.veg_type][h ? 1 : 0],
  time: d => t(`about ${d.eta_minutes} minutes`, `lagbhag ${d.eta_minutes} minute`), rating: d => () => `rated ${d.rating}`,
  allergens: d => { const all = d.allergens.map(a => a.replace('_', ' ')); return all.length ? t(`lists ${and(all, 'and')}`, `list mein ${and(all, 'aur')}`) : t('lists no allergens', 'list mein koi allergen nahi') },
}
const WORD = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten']
export const say = {
  join: (a: Text | null, b: Text): Text => h => (a ? `${a(h)} ${b(h)}` : b(h)),
  offer: (all: OptionCard[]): Text => {
    if (all.length > 3) return say.options
    const named = all.map(d => `${d.name} for ${rs(d.price)} from ${d.restaurant}`), hindi = all.map(d => `${d.restaurant} se ${d.name}, ${rs(d.price)}`)
    return all.length === 1 ? t(`I found ${named[0]}. Shall I add it?`, `${hindi[0]} mein mil raha hai. Daal doon?`) : t(`I found ${and(named, 'and')}. Which one would you like?`, `Yeh mile: ${hindi.join('; ')}. Kaunsa chahiye?`)
  },
  facts: (all: OptionCard[], facts: (typeof FACTS)[number][], ask: boolean): Text => h => [
    ...all.map(d => `${d.name} from ${d.restaurant}: ${(facts.length ? facts : (['price', 'spice'] as const)).map(f => FACT[f](d)(h)).join(', ')}.`),
    ...(facts.includes('allergens') ? [h ? 'Yeh kitchen ki apni list hai, guarantee nahi.' : "That is the kitchen's own list, not a promise."] : []),
    ...(ask ? [all.length > 1 ? (h ? 'Kaunsa chahiye?' : 'Which one would you like?') : h ? 'Daal doon?' : 'Shall I add it?'] : []),
  ].join(' '),
  notExactly: (allergy: boolean) => t(allergy ? 'What you asked for contains something you avoid.' : 'I could not find exactly that near you.', allergy ? 'Usme aisi cheez hai jo aap avoid karte hain.' : 'Bilkul waisa kuch nahi mila.'),
  kitchens: (names: string[]) => t(`I cannot find a restaurant with that name. Did you mean ${and(names, 'or')}?`, `Is naam ka restaurant nahi mila. Kya aap ${and(names, 'ya')} keh rahe hain?`),
  foodPart: t('I can only help with the food part.', 'Main sirf khane wale hisse mein madad kar sakta hoon.'),
  thanks: t('Happy to help. Tell me when you are hungry again.', 'Khushi hui. Jab bhook lage, bata dijiye.'),
  help: {
    how_to_order: t('Tell me a dish, a taste or a budget. I show you the bill, and nothing is ordered before your yes.', 'Dish, swaad ya budget bataiye. Main bill dikhata hoon, aur aapke haan se pehle kuch order nahi hota.'),
    cancel: t(`You can cancel for ${CANCEL_S / 60} minutes after you order. Say "cancel my order".`, `Order ke baad ${CANCEL_S / 60} minute tak cancel kar sakte hain. Boliye "cancel my order".`),
    track: t('Say "where is my order", or open Orders to see every step.', 'Boliye "where is my order", ya Orders kholiye.'),
    offers: t('The best offer is already in the price on your bill. Inviting a friend can also earn you a ₹200 coupon.', 'Sabse achha offer bill ke daam mein pehle se hai. Dost ko invite karke ₹200 ka coupon bhi mil sakta hai.'),
    food_rules: t('Your diet and allergies are kept in your profile, and I cannot switch them off. Tell me a change, such as "add peanut to my allergies", and press Apply.', 'Aapki diet aur allergies profile mein hain, main unhe band nahi kar sakta. Badlav bataiye, jaise "add peanut to my allergies", phir Apply dabaiye.'),
    address: t('Say "change my address", or press the address at the top.', 'Boliye "change my address", ya upar address dabaiye.'),
    incognito: t('Press Incognito in a new chat. That order stays out of your orders, usual dishes and savings.', 'Naye chat mein Incognito dabaiye. Woh order aapki list mein nahi dikhega.'),
    friends: t('Put one dish in the tiffin and press "Order with friends". The link opens only that tiffin.', 'Tiffin mein ek dish daaliye aur "Order with friends" dabaiye. Link sirf wahi tiffin kholta hai.'),
    real_delivery: t('This is a demo, so nobody cooks or rides. The times are real estimates.', 'Yeh ek demo hai, isliye asli khana nahi aata. Samay asli andaaza hai.'),
    account: t('Open your profile to change your details, log out or delete your account.', 'Details badalne, log out karne ya account hatane ke liye profile kholiye.'),
  } satisfies Record<(typeof HELP)[number], Text>,
  preview: (c: CartView, twice: boolean, budget: number | null, guest = false) => t(
    `${list(c)} from ${c.restaurant!.name}. ${rs(c.to_pay)}${c.offer ? ` after ${rs(c.offer.saves)} off` : ''}, about ${c.eta_minutes} minutes.${budget && c.to_pay > budget ? ` That is over your usual ${rs(budget)}.` : ''} ${guest ? 'To place it, sign up or log in.' : `Shall I place it?${twice ? ' I will check once more before ordering.' : ''}`}`,
    `${c.restaurant!.name} se ${list(c)}. ${rs(c.to_pay)}${c.offer ? `, ${rs(c.offer.saves)} ki bachat ke saath` : ''}, lagbhag ${c.eta_minutes} minute.${budget && c.to_pay > budget ? ` Yeh aapke ${rs(budget)} ke budget se zyada hai.` : ''} ${guest ? 'Order karne ke liye sign up ya log in kijiye.' : 'Order kar doon?'}`),
  again: (total: number, above: boolean) => t(`Checking once more: this order is ${rs(total)}${above ? `, above ₹2,000${total > 2000 ? '' : ' before the discount'}` : ', over your usual budget'}. Do you still want it?`, `Ek baar aur pooch raha hoon: yeh order ${rs(total)} ka hai${above ? `, ${total > 2000 ? '' : 'discount se pehle '}₹2,000 se zyada` : ', budget se zyada'}. Pakka karoon?`),
  placed: (id: string, eta: number, saved: number, cancel: string) => t(`Order ${id} is placed. It should reach you in about ${eta} minutes.${saved ? ` You saved ${rs(saved)}.` : ''} You can cancel it for ${cancel}.`, `Order ${id} ho gaya. Lagbhag ${eta} minute mein pahunch jayega.${saved ? ` Aapne ${rs(saved)} bachaye.` : ''} ${cancel} tak cancel kar sakte hain.`),
  passkey: t('One more step. Confirm this order with your passkey on the screen. Nothing is ordered before that.', 'Bas ek kadam aur. Screen par passkey se order confirm kijiye. Uske pehle kuch order nahi hoga.'),
  twoKitchens: (dish: string, from: string, now: string) => t(`${dish} is from ${from}, and this tiffin has food from ${now}. One order comes from one kitchen. Should I empty this tiffin and add it instead?`, `${dish} ${from} se hai, aur is tiffin mein ${now} ka khana hai. Ek order ek hi kitchen se aata hai. Tiffin khali karke yeh daal doon?`),
  invoices: (count: number, last: { charged: number; restaurant: string; cancelled_at: string | null }, more: boolean) => (count > 1
    ? t(`Here are your last ${count} invoices. Press one to open it.${more ? ' Older ones are under Orders.' : ''}`, `Yeh rahe aapke pichhle ${count} invoice. Kholne ke liye dabaiye.${more ? ' Purane Orders mein hain.' : ''}`)
    : t(`Here is your invoice from ${last.restaurant}: ${last.cancelled_at ? 'cancelled, so not charged' : rs(last.charged)}.`, `Yeh raha ${last.restaurant} ka invoice: ${last.cancelled_at ? 'order cancel hua tha, isliye koi charge nahi' : rs(last.charged)}.`)),
  noneFrom: (name: string) => t(`You have no orders from ${name}.`, `${name} se aapka koi order nahi hai.`),
  notHere: (food: string, city: string, cities: string[], more: boolean) => t(
    `No kitchen in ${city} has ${food}.${cities.length ? ` You can get it in ${cities.join(', ').replace(/, (?=[^,]*$)/, ' and ')}.` : ''} ${more ? 'These come closest here. Which one should I prepare?' : 'What else would you like?'}`,
    `${city} ki kisi kitchen mein ${food} nahi hai.${cities.length ? ` Yeh ${cities.join(', ')} mein milta hai.` : ''} ${more ? 'Yahan yeh sabse kareeb hain. Kaunsa banwaoon?' : 'Aur kya chahiye?'}`),
  noneFits: (names: string[]) => t(`I found no ${names.join(' or ')} that fits.`, `${names.map(n => n[0]!.toUpperCase() + n.slice(1)).join(' ya ')} abhi nahi mila.`),
  notSold: (names: string[]) => t(`No kitchen here has ${names.join(' or ')}.`, `Kisi kitchen mein ${names.join(' ya ')} nahi hai.`),
  leftOut: (names: string[]) => t(`I could not add this: ${names.join(', ')}.`, `Yeh nahi daal paya: ${names.join(', ')}.`),
  otherKitchens: (names: string[]) => t(`${names.join(', ')}: ${names.length > 1 ? 'these come' : 'this comes'} from another kitchen, so press below to order ${names.length > 1 ? 'them' : 'it'} separately.`, `${names.join(', ')}: ${names.length > 1 ? 'yeh doosri kitchen se aate hain' : 'yeh doosri kitchen se aata hai'}, isliye neeche dabakar alag order kijiye.`),
  needPlace: t('Where should it go? Add the address and share its location, and I will show you the bill.', 'Kahan bhejna hai? Address aur location daaliye, phir main bill dikhata hoon.'),
  signUp: (n: number) => t(`One step left: placing an order needs an account. Sign up or log in, and ${n === 1 ? 'your dish comes' : `your ${n} dishes come`} with you.`, `Bas ek step baaki hai: order ke liye account chahiye. Sign up ya log in kijiye, ${n === 1 ? 'aapki dish saath aayegi' : `aapki ${n} dishes saath aayengi`}.`),
  logIn: (what: 'orders' | 'invoices') => t(`Your ${what} are kept in your account. Log in to see them.`, `Aapke ${what} account mein rehte hain. Dekhne ke liye log in kijiye.`),
  place: t('Sure. Choose a saved place or add a new address with its location.', 'Zaroor. Saved jagah chuniye, ya naya address aur location daaliye.'),
  changed: (lines: string[], safer: boolean) => (lines.length
    ? t(`Nothing is changed yet. Compare the old and the new on the screen, then press Apply: ${lines.join(', ')}.${safer ? ' This tiffin already follows the stricter rule.' : ''}`, `Abhi kuch nahi badla. Screen par purana aur naya dekhiye, phir Apply dabaiye: ${lines.join(', ')}.${safer ? ' Yeh tiffin abhi se naya, sakht rule maanta hai.' : ''}`)
    : t('It is set that way already.', 'Yeh pehle se aisa hi hai.')),
  kept: t('Not ordered. Your cart is saved if you want to change something.', 'Order nahi kiya. Cart saved hai, kuch badalna ho toh bataiye.'),
  ofWhich: (n: number) => t(`${WORD[n] ?? n} of which dish?`, `Kaunsi dish ${n} chahiye?`),
  ofWhat: (n: number) => t(`${WORD[n] ?? n} of what? Your cart is empty, so tell me a dish and I will find it.`, `${n} kya? Cart khaali hai, dish ka naam bataiye.`),
  which: t('Which dish should I change?', 'Kaunsi dish badalni hai?'), mood: (part: string) => t(`Happy to. What are you in the mood for this ${part}?`, 'Zaroor. Kya khane ka mann hai?'),
  scope: t('I only handle food orders on Twiggy. What would you like to eat?', 'Main sirf Twiggy par khana order karne mein madad karta hoon. Kya khayenge?'),
  cleared: t('Your cart is empty now. What would you like instead?', 'Cart khaali kar diya. Ab kya mangwayein?'), emptyCart: t('Your cart is empty. What would you like to eat?', 'Cart khaali hai. Kya khayenge?'),
  cart: (c: CartView) => t(`You have ${list(c)} from ${c.restaurant!.name}. You pay ${rs(c.to_pay)}.`, `${c.restaurant!.name} se ${list(c)}. Total ${rs(c.to_pay)}.`),
  status: (id: string, s: string) => t(`Order ${id}: ${({ PLACED: 'sent to the restaurant', ACCEPTED: 'accepted by the restaurant', PREPARING: 'being cooked', OUT_FOR_DELIVERY: 'on the way to you', DELIVERED: 'delivered', CANCELLED: 'cancelled' } as Record<string, string>)[s]}.`, `Order ${id}: ${({ PLACED: 'restaurant ko bhej diya', ACCEPTED: 'restaurant ne accept kiya', PREPARING: 'ban raha hai', OUT_FOR_DELIVERY: 'raste mein hai', DELIVERED: 'pahunch gaya', CANCELLED: 'cancel ho gaya' } as Record<string, string>)[s]}.`),
  arrives: (min: number) => t(`It should reach you in about ${min} ${min === 1 ? 'minute' : 'minutes'}.`, `Lagbhag ${min} minute mein pahunch jayega.`),
  last: (o: { items: { name: string; quantity: number }[]; restaurant: { name: string }; total: number }, done: boolean) => t(`Your last order was ${o.items.map(i => `${i.quantity} × ${i.name}`).join(', ')} from ${o.restaurant.name}, ${rs(o.total)}, ${done ? 'delivered' : 'cancelled'}. Shall I order it again?`, `Pichhla order: ${o.restaurant.name} se ${o.items.map(i => `${i.quantity} × ${i.name}`).join(', ')}, ${rs(o.total)}, ${done ? 'pahunch gaya' : 'cancel ho gaya'}. Phir se order karoon?`),
  replace: (c: CartView) => t(`Your tiffin already has ${list(c)}. Replace it with your last order?`, `Tiffin mein pehle se ${list(c)} hai. Uski jagah pichhla order daal doon?`),
  moved: (kitchen: string, city: string) => t(`${kitchen} does not deliver to ${city}, so I looked for the same dishes near you.`, `${kitchen} ${city} mein deliver nahi karta, isliye maine wahi dishes aapke paas dhoondhi.`),
  nearest: (over: 'price' | 'time' | 'both', price: number | undefined, min: number | undefined) => t(
    `${over === 'time' ? `Nothing like that reaches you within ${min} minutes. These are the quickest.` : over === 'price' ? `Nothing like that costs ${rs(price!)} or less. These are the cheapest.` : `Nothing like that fits both ${rs(price!)} and ${min} minutes. These come closest.`} Which one should I prepare?`,
    `${over === 'time' ? `${min} minute mein aisa kuch nahi pahunchega. Yeh sabse jaldi aayenge.` : over === 'price' ? `${rs(price!)} tak aisa kuch nahi mila. Yeh sabse saste hain.` : `${rs(price!)} aur ${min} minute, dono mein aisa kuch nahi mila. Yeh sabse kareeb hain.`} Kaunsa chahiye?`),
  slower: (min: number, max: number) => t(`That takes about ${min} minutes, longer than the ${max} you asked for. Is ${min} minutes fine?`, `Isme lagbhag ${min} minute lagenge, aapke ${max} minute se zyada. ${min} minute chalega?`),
  noOrders: t('You have no orders yet. What would you like to eat?', 'Abhi koi order nahi hai. Kya khayenge?'), askCancel: (id: string, name: string) => t(`Cancel order ${id} from ${name}?`, `${name} ka order ${id} cancel kar doon?`), keptOrder: t('Okay, the order stays as it is.', 'Theek hai, order chalu rahega.'),
  noUsual: t("I don't have a usual for you there yet. What would you like to eat?", 'Wahan aapka koi usual nahi mila. Kya khayenge?'), backup: (exact: boolean) => t(`I can only do simple searches right now. ${exact ? 'These fit your rules' : 'I could not find exactly that, but these fit your rules'}. Which one should I prepare?`, `Abhi thoda busy hoon, isliye seedha search kiya. ${exact ? 'Inme' : 'Bilkul waisa nahi mila, par yeh aapke liye theek hain. Inme'} se kaunsa chahiye?`),
  raise: (total: number, max: number) => t(`That makes it ${rs(total)}, over the ${rs(max)} you set for this order. Raise the limit to ${rs(total)}?`, `Isse total ${rs(total)} ho jayega, aapki ${rs(max)} ki limit se zyada. Limit ${rs(total)} kar doon?`),
  noKitchen: (city: string, want: string, noMeat: number, inProfile: boolean) => t(
    `${want === 'pure_veg' ? `No open kitchen in ${city} is fully vegetarian.${noMeat ? ` ${noMeat} cook no meat, but they do use egg.` : ' They all cook egg or meat too.'}` : `Every open kitchen in ${city} also cooks meat.`} ${inProfile ? 'You can change your kitchen choice in your profile.' : 'I can still find vegetarian dishes. Is that fine?'}`,
    `${want === 'pure_veg' ? `${city} mein abhi koi pure veg kitchen khuli nahi hai.${noMeat ? ` ${noMeat} kitchens mein meat nahi banta, par egg use hota hai.` : ' Sabhi mein egg ya meat bhi banta hai.'}` : `${city} ki har khuli kitchen mein meat bhi banta hai.`} ${inProfile ? 'Aap profile mein yeh badal sakte hain.' : 'Veg dishes phir bhi mil jayengi. Chalega?'}`),
  nothing: t('I found nothing that fits all of that. Try a different dish or a higher price.', 'Abhi aisa kuch nahi mila. Koi aur dish ya thoda zyada budget try karein.'), options: t('These fit what you asked for. Which dish would you like?', 'Yeh options hain. Kaunsi dish chahiye?'),
}

const isFixed = (v: unknown): v is Text => { if (typeof v !== 'function' || v.length !== 1) return false; const said = (v as (h: boolean) => unknown)(false); return typeof said === 'string' }
export const fixedReplies = (): string[] => Object.values(say).flatMap((v): unknown[] => (typeof v === 'object' ? Object.values(v) : [v])).flatMap(v => { try { return isFixed(v) ? [v(false), v(true)] : [] } catch { return [] } })
