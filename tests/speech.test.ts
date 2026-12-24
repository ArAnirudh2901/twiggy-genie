import { describe, expect, test } from 'bun:test'
import { hindiSpeech, numberWords, pickVoice, plainSpeech } from '@/domain/speech'
import dishes from '../data/dishes.json'
import kitchens from '../data/restaurants.json'

const names = (x: unknown): string[] => ((Array.isArray(x) ? x : Object.values(x as object).find(Array.isArray)) as { name: string }[]).map(r => r.name)
const ENGLISH = new Set('lemon rice chicken chilli egg fried noodles roll sprouts salad millet grilled bowl fruit custard peanut chocolate brownie butter fish fry crab prawn curry combo large regular special coastal cafe co corner express hub house point kitchen junction dragon green grill royal spice sweet urban'.split(' '))

describe('speech', () => {
  test('every Indian word in the data is written in Hindi letters', () => { const left = new Set([...names(dishes), ...names(kitchens)].flatMap(n => hindiSpeech(n).toLowerCase().match(/[a-z]+/g) ?? [])); expect([...left].filter(w => !ENGLISH.has(w))).toEqual([]) })
  test('reads a real reply with English numbers', () => expect(hindiSpeech('1 × Medu Vada (Large) from Tadka Cafe 73. ₹1,430, about 20 minutes.')).toBe('वन मेदु वड़ा Large from तड़का Cafe सेवनटी थ्री. वन थाउज़ंड फ़ोर हंड्रेड थर्टी रुपीज़, about ट्वेंटी minutes.'))
  test('numbers', () => { expect(numberWords(0)).toBe('ज़ीरो'); expect(numberWords(100)).toBe('वन हंड्रेड'); expect(numberWords(1099)).toBe('वन थाउज़ंड नाइनटी नाइन'); expect(hindiSpeech('₹1, 4.5 stars, 99999999999')).toBe('वन रुपी, फ़ोर पॉइंट फ़ाइव stars, 99999999999'); for (let n = 0; n < 20_000; n++) expect(numberWords(n)).not.toMatch(/undefined|-/) })
  test('an English voice gets English text', () => expect(plainSpeech('2 × Dabeli. ₹92, or ₹1.')).toBe('2 Dabeli. 92 rupees, or 1 rupee.'))
  test('prefers the device\'s own Hindi voice, and copes with none', () => {
    const v = (lang: string, localService = true) => ({ lang, localService }), online = v('hi-IN', false), own = v('hi_IN'), en = v('en-IN')
    expect(pickVoice([en, online, own])).toEqual({ voice: own, hindi: true }); expect(pickVoice([en, online])).toEqual({ voice: online, hindi: true }); expect(pickVoice([v('en-US'), en])).toEqual({ voice: en, hindi: false }); expect(pickVoice([])).toEqual({ voice: undefined, hindi: false })
  })
})
