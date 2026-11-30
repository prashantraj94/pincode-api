// India's PIN codes (India Post's directory, made small by scripts/build-pincodes.ts): which district and state a PIN
// code is in, which PIN codes a city has, and whether a PIN code belongs to a city. There is no "city" in the directory:
// a city is matched by its district ("Pune" - PUNE; "Bengaluru" - BENGALURU URBAN), by its state where the state is
// the city ("Delhi" - its districts are SOUTH DELHI, NORTH WEST DELHI, ...), and only failing those by a post office's
// name (a town that is not a district).

export interface PinData {
  source: string;
  made: string;
  offices: number;
  /** PIN code -> d: district, s: state, o: its post offices, dl: some office delivers there */
  pins: Record<string, { d: string; s: string; o: string[]; dl: boolean }>;
}

export interface PinInfo {
  pincode: string;
  district: string;
  state: string;
  offices: string[];
  delivery: boolean;
  /** India Post's file gives no state ("NA") for this PIN code: the state is the one of the other PIN codes that start
   *  with the same 3 digits (its sorting area) */
  stateInferred?: true;
}

export interface CityPins {
  city: string;
  /** how the city was found: its district, its state (Delhi), or a post office of that name */
  matchedBy: 'district' | 'state' | 'office';
  /** the districts (and states) it was matched to */
  places: string[];
  /** its PIN codes where post is delivered (the ones a person lives at), then the rest */
  pincodes: string[];
  /** how many of them, from the start, are delivered to */
  delivery: number;
}

export interface PinCheck {
  pincode: string;
  /** the city asked about, if one was */
  city?: string;
  /** the PIN code is in the city and/or state asked about */
  correct: boolean;
  /** when both a city and a state were asked about: each on its own */
  cityCorrect?: boolean;
  stateCorrect?: boolean;
  /** a city or state name that was not found: names close to it */
  didYouMean?: string[];
  /** the PIN code is not in India Post's list at all */
  unknown?: boolean;
  district?: string;
  state?: string;
  why: string;
}

// old names and spellings people still use -> the name in the directory
const ALIASES: Record<string, string> = {
  BANGALORE: 'BENGALURU',
  BOMBAY: 'MUMBAI',
  CALCUTTA: 'KOLKATA',
  MADRAS: 'CHENNAI',
  GURGAON: 'GURUGRAM',
  POONA: 'PUNE',
  BARODA: 'VADODARA',
  TRIVANDRUM: 'THIRUVANANTHAPURAM',
  COCHIN: 'ERNAKULAM',
  KOCHI: 'ERNAKULAM',
  MYSORE: 'MYSURU',
  MANGALORE: 'DAKSHINA KANNADA',
  MANGALURU: 'DAKSHINA KANNADA',
  'NEW DELHI': 'DELHI',
  PONDICHERRY: 'PUDUCHERRY',
  ALLAHABAD: 'PRAYAGRAJ',
  BENARES: 'VARANASI',
  BANARAS: 'VARANASI',
  NOIDA: 'GAUTAM BUDDHA NAGAR',
  'GREATER NOIDA': 'GAUTAM BUDDHA NAGAR',
  VIZAG: 'VISAKHAPATANAM',
  VISAKHAPATNAM: 'VISAKHAPATANAM',
  'NAVI MUMBAI': 'THANE',
  AHMEDABAD: 'AHMADABAD',
  BELGAUM: 'BELAGAVI',
  GULBARGA: 'KALABURAGI',
  SHIMOGA: 'SHIVAMOGGA',
  TUMKUR: 'TUMAKURU',
  BELLARY: 'BALLARI',
  BIJAPUR: 'VIJAYAPURA',
  MOHALI: 'S A S NAGAR',
  TRICHY: 'TIRUCHIRAPPALLI',
  TIRUCHIRAPALLI: 'TIRUCHIRAPPALLI',
  CALICUT: 'KOZHIKODE',
  TRICHUR: 'THRISSUR',
  OOTY: 'THE NILGIRIS',
  NELLORE: 'SPSR NELLORE',
  KUTCH: 'KACHCHH',
  MEHSANA: 'MAHESANA',
  GAUHATI: 'KAMRUP METRO',
  GUWAHATI: 'KAMRUP METRO',
  BHUBANESHWAR: 'KHORDHA',
  BHUBANESWAR: 'KHORDHA',
  JAMSHEDPUR: 'EAST SINGHBUM',
  'DEHRA DUN': 'DEHRADUN',
};

// the names and short forms people use for a state -> India Post's name ("&" is read as AND first)
const STATE_ALIASES: Record<string, string> = {
  ORISSA: 'ODISHA',
  OD: 'ODISHA',
  OR: 'ODISHA',
  PONDICHERRY: 'PUDUCHERRY',
  PONDY: 'PUDUCHERRY',
  PY: 'PUDUCHERRY',
  UTTARANCHAL: 'UTTARAKHAND',
  UK: 'UTTARAKHAND',
  UT: 'UTTARAKHAND',
  'J AND K': 'JAMMU AND KASHMIR',
  JK: 'JAMMU AND KASHMIR',
  'JAMMU KASHMIR': 'JAMMU AND KASHMIR',
  KASHMIR: 'JAMMU AND KASHMIR',
  'NEW DELHI': 'DELHI',
  'NCT OF DELHI': 'DELHI',
  'NCT DELHI': 'DELHI',
  DL: 'DELHI',
  'ANDAMAN AND NICOBAR': 'ANDAMAN AND NICOBAR ISLANDS',
  ANDAMAN: 'ANDAMAN AND NICOBAR ISLANDS',
  'A AND N': 'ANDAMAN AND NICOBAR ISLANDS',
  AN: 'ANDAMAN AND NICOBAR ISLANDS',
  'DADRA AND NAGAR HAVELI AND DAMAN AND DIU': 'THE DADRA AND NAGAR HAVELI AND DAMAN AND DIU',
  'DADRA AND NAGAR HAVELI': 'THE DADRA AND NAGAR HAVELI AND DAMAN AND DIU',
  'DAMAN AND DIU': 'THE DADRA AND NAGAR HAVELI AND DAMAN AND DIU',
  DNH: 'THE DADRA AND NAGAR HAVELI AND DAMAN AND DIU',
  DD: 'THE DADRA AND NAGAR HAVELI AND DAMAN AND DIU',
  CHATTISGARH: 'CHHATTISGARH',
  CHHATISGARH: 'CHHATTISGARH',
  CG: 'CHHATTISGARH',
  CT: 'CHHATTISGARH',
  TELENGANA: 'TELANGANA',
  TS: 'TELANGANA',
  TG: 'TELANGANA',
  AP: 'ANDHRA PRADESH',
  AR: 'ARUNACHAL PRADESH',
  AS: 'ASSAM',
  BR: 'BIHAR',
  CH: 'CHANDIGARH',
  GA: 'GOA',
  GJ: 'GUJARAT',
  HR: 'HARYANA',
  HP: 'HIMACHAL PRADESH',
  JH: 'JHARKHAND',
  KA: 'KARNATAKA',
  KL: 'KERALA',
  LA: 'LADAKH',
  LD: 'LAKSHADWEEP',
  MP: 'MADHYA PRADESH',
  MH: 'MAHARASHTRA',
  MN: 'MANIPUR',
  ML: 'MEGHALAYA',
  MZ: 'MIZORAM',
  NL: 'NAGALAND',
  PB: 'PUNJAB',
  RJ: 'RAJASTHAN',
  SK: 'SIKKIM',
  TN: 'TAMIL NADU',
  TR: 'TRIPURA',
  UP: 'UTTAR PRADESH',
  WB: 'WEST BENGAL',
};

/** A state name as the directory spells it ("J&K" -> "J AND K"); aliases are applied by PinDirectory.stateName. */
const stateKey = (s: string) => placeName(s.replace(/&/g, ' and '));

// a state this big is no city ("Gujarat"); Delhi, Chandigarh, Puducherry, Goa are small enough to be one place
const CITY_STATE_MAX = 200;

/** A place name as the directory spells it: capitals, single spaces, no dots or dashes. */
export const placeName = (s: string) =>
  s
    .toUpperCase()
    .replace(/[^A-Z ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const words = (s: string) => ` ${placeName(s)} `;

export class PinDirectory {
  private byDistrict = new Map<string, string[]>();
  private byState = new Map<string, string[]>();
  /** [office name as placeName spells it, its PIN code], sorted by name (see officePins) */
  private offices: [string, string][] = [];

  /** PIN codes whose state was filled in (India Post gives "NA") */
  private inferred = new Set<string>();

  constructor(private readonly data: PinData) {
    this.fillMissingStates();
    for (const [pin, p] of Object.entries(data.pins)) {
      const d = placeName(p.d);
      const s = placeName(p.s);
      (this.byDistrict.get(d) ?? this.byDistrict.set(d, []).get(d)!).push(pin);
      (this.byState.get(s) ?? this.byState.set(s, []).get(s)!).push(pin);
      for (const o of p.o) this.offices.push([placeName(o), pin]);
    }
    this.offices.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  /** India Post's file has "NA" as the state of ~120 PIN codes (mostly special offices such as "NDC Faridabad").
   *  Fill it from the PIN codes that share the first 3 digits (the sorting area), when at least 95% of those are in
   *  one state; otherwise leave it unknown. (The data object is changed in place, once, at start.) */
  private fillMissingStates() {
    const areas = new Map<string, Map<string, number>>();
    for (const [pin, p] of Object.entries(this.data.pins)) {
      if (p.s === 'NA') continue;
      const key = pin.slice(0, 3);
      const area = areas.get(key) ?? areas.set(key, new Map()).get(key)!;
      area.set(p.s, (area.get(p.s) ?? 0) + 1);
    }
    for (const [pin, p] of Object.entries(this.data.pins)) {
      if (p.s !== 'NA') continue;
      const area = areas.get(pin.slice(0, 3));
      if (!area) continue;
      const total = Array.from(area.values()).reduce((a, b) => a + b, 0);
      const [top, n] = Array.from(area.entries()).sort((a, b) => b[1] - a[1])[0];
      if (n / total >= 0.95) {
        this.data.pins[pin] = { ...p, s: top };
        this.inferred.add(pin);
      }
    }
  }

  get size() {
    return Object.keys(this.data.pins).length;
  }

  get about() {
    return { source: this.data.source, made: this.data.made, offices: this.data.offices, pincodes: this.size };
  }

  lookup(pincode: string): PinInfo | undefined {
    const pin = pincode.trim();
    const p = this.data.pins[pin];
    if (!p) return undefined;
    return { pincode: pin, district: p.d, state: p.s, offices: p.o, delivery: p.dl, ...(this.inferred.has(pin) ? { stateInferred: true as const } : {}) };
  }

  /** The city's PIN codes - or undefined when no district, state or post office has that name. */
  cityPins(city: string): CityPins | undefined {
    const asked = placeName(city);
    if (!asked) return undefined;
    const name = ALIASES[asked] ?? asked;
    const order = (pins: string[]) => {
      const uniq = Array.from(new Set(pins)).sort();
      const dl = uniq.filter((p) => this.data.pins[p].dl);
      return { pincodes: [...dl, ...uniq.filter((p) => !this.data.pins[p].dl)], delivery: dl.length };
    };
    // a state named like the city is the city (Delhi, Chandigarh); a big state is no city
    const state = this.byState.get(name);
    if (state && state.length <= CITY_STATE_MAX) return { city, matchedBy: 'state', places: [name], ...order(state) };
    if (state) return undefined;
    // every district with the name as a whole word ("MUMBAI" and "MUMBAI SUBURBAN"; "BENGALURU URBAN" and "RURAL")
    const districts = Array.from(this.byDistrict.keys()).filter((d) => words(d).includes(` ${name} `));
    if (districts.length) return { city, matchedBy: 'district', places: districts, ...order(districts.flatMap((d) => this.byDistrict.get(d)!)) };
    // a town that is no district: the PIN codes of the post offices of that name
    const offices = this.officePins(name);
    if (offices.length) return { city, matchedBy: 'office', places: Array.from(new Set(offices.map((p) => placeName(this.data.pins[p].d)))), ...order(offices) };
    return undefined;
  }

  /** India Post's name of a state ("Orissa", "J&K", "up" -> ODISHA, JAMMU AND KASHMIR, UTTAR PRADESH), or undefined. */
  stateName(state: string): string | undefined {
    const key = stateKey(state);
    const name = STATE_ALIASES[key] ?? key;
    return name && name !== 'NA' && this.byState.has(name) ? name : undefined;
  }

  /** Whether the PIN code is in the city and/or the state, said in plain words. */
  check(pincode: string, city?: string, state?: string): PinCheck {
    const pin = pincode.trim();
    city = city?.trim() || undefined;
    state = state?.trim() || undefined;
    const asked = city ? { pincode: pin, city } : { pincode: pin };
    if (!/^[1-9]\d{5}$/.test(pin)) return { ...asked, correct: false, unknown: true, why: 'A PIN code has 6 digits and does not start with 0.' };
    const info = this.lookup(pin);
    if (!info) return { ...asked, correct: false, unknown: true, why: `${pin} is not in India Post's list of PIN codes.` };
    const where = `${info.district}, ${info.state}`;
    const at = { district: info.district, state: info.state };
    const said = [city, state].filter(Boolean).join(', ');

    // a name that is not found: say so, with where the PIN code really is
    if (state && !this.stateName(state)) return { ...asked, correct: false, ...at, why: `No state "${state}" in India Post's list - ${pin} is in ${where}.`, didYouMean: this.suggestState(state) };
    const found = city ? this.cityPins(city) : undefined;
    if (city && !found) {
      const isState = this.isState(city);
      return { ...asked, correct: false, ...at, why: `${isState ? `${city} is a state, not a city` : `No city "${city}" in India Post's list`} - ${pin} is in ${where}.`, ...(isState ? {} : { didYouMean: this.suggest(city) }) };
    }
    if (state && info.state === 'NA') return { ...asked, correct: false, ...at, why: `India Post's list gives no state for ${pin} (it is in ${info.district}) - it cannot be checked against ${state}.` };

    const cityOk = found ? found.pincodes.includes(pin) : undefined;
    const stateOk = state ? info.state === this.stateName(state) : undefined;
    const correct = cityOk !== false && stateOk !== false;
    const both = city && state ? { cityCorrect: cityOk!, stateCorrect: stateOk! } : {};
    let why: string;
    if (correct) why = `${pin} is in ${where} - ${said}.`;
    else if (city && state && (cityOk || stateOk)) why = `${pin} is in ${where} - ${cityOk ? city : state}, but not ${cityOk ? state : city}.`;
    else why = `${pin} is in ${where} - not ${said}.`;
    return { ...asked, correct, ...both, ...at, why };
  }

  /** State names close to one not found ("Gujrat" - GUJARAT). */
  suggestState(state: string, max = 3): string[] {
    const name = stateKey(state);
    if (!name) return [];
    return Array.from(this.byState.keys())
      .filter((s) => s !== 'NA')
      .map((s) => ({ s, n: distance(name, s) }))
      .filter((x) => x.n <= Math.max(2, Math.floor(name.length / 3)) || x.s.startsWith(name))
      .sort((a, b) => a.n - b.n || a.s.localeCompare(b.s))
      .slice(0, max)
      .map((x) => x.s);
  }

  /** PIN codes with a post office named `name`, or `name` and more words ("LONAVALA BAZAR"), in PIN code order. */
  private officePins(name: string): string[] {
    // the office names are sorted once, at the start: the names that start with `name` sit together, found by a
    // binary search (reading all 1.6 lakh offices for each question took ~40 ms, too slow for a free Cloudflare Worker)
    const list = this.offices;
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid][0] < name) lo = mid + 1;
      else hi = mid;
    }
    const pins = new Set<string>();
    for (let i = lo; i < list.length && list[i][0].startsWith(name); i++) {
      const o = list[i][0];
      if (o.length === name.length || o[name.length] === ' ') pins.add(list[i][1]);
    }
    return Array.from(pins).sort();
  }

  /** A state too big to be one city ("Gujarat"). */
  isState(name: string): boolean {
    return (this.byState.get(placeName(name))?.length ?? 0) > CITY_STATE_MAX;
  }

  /** Names close to one not found ("Pnue" - PUNE), for "did you mean". */
  suggest(city: string, max = 5): string[] {
    const name = placeName(city);
    if (!name) return [];
    const all = Array.from(new Set([...this.byDistrict.keys(), ...this.byState.keys()]));
    return all
      .map((d) => ({ d, n: distance(name, d) }))
      .filter((x) => x.n <= Math.max(2, Math.floor(name.length / 3)) || x.d.startsWith(name))
      .sort((a, b) => a.n - b.n || a.d.localeCompare(b.d))
      .slice(0, max)
      .map((x) => x.d);
  }
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length];
}
