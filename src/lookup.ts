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
  city: string;
  /** the PIN code is in that city */
  correct: boolean;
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

  constructor(private readonly data: PinData) {
    for (const [pin, p] of Object.entries(data.pins)) {
      const d = placeName(p.d);
      const s = placeName(p.s);
      (this.byDistrict.get(d) ?? this.byDistrict.set(d, []).get(d)!).push(pin);
      (this.byState.get(s) ?? this.byState.set(s, []).get(s)!).push(pin);
      for (const o of p.o) this.offices.push([placeName(o), pin]);
    }
    this.offices.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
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
    return p && { pincode: pin, district: p.d, state: p.s, offices: p.o, delivery: p.dl };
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

  /** Whether the PIN code is in the city, said in plain words. */
  check(pincode: string, city: string): PinCheck {
    const pin = pincode.trim();
    const info = this.lookup(pin);
    if (!/^[1-9]\d{5}$/.test(pin)) return { pincode: pin, city, correct: false, unknown: true, why: 'A PIN code has 6 digits and does not start with 0.' };
    if (!info) return { pincode: pin, city, correct: false, unknown: true, why: `${pin} is not in India Post's list of PIN codes.` };
    const where = `${info.district}, ${info.state}`;
    const found = this.cityPins(city);
    if (!found) return { pincode: pin, city, correct: false, district: info.district, state: info.state, why: `${this.isState(city) ? `${city} is a state, not a city` : `No city "${city}" in India Post's list`} - ${pin} is in ${where}.` };
    const correct = found.pincodes.includes(pin);
    return {
      pincode: pin,
      city,
      correct,
      district: info.district,
      state: info.state,
      why: correct ? `${pin} is in ${where} - ${city}.` : `${pin} is in ${where} - not ${city}.`,
    };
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
