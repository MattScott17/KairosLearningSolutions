// What the kiosk test double (kiosk-double.mjs) answers. Kept apart from the server so tests can
// import the data without starting a second server.

export const openClasses = {
  classes: [
    {
      id: "writing-lab",
      name: "Writing Lab",
      description: "Small-group writing for confident young writers.",
      subject: "Writing",
      grades: "Grades 3 to 5",
      schedule: "Mondays 1:00 to 2:30 PM",
      dates: "Jan 12 to May 18",
      price: "$160 a month",
      billing: "Billed monthly",
      registrationFee: "$75.00",
      isFull: false,
    },
    {
      id: "art-studio",
      name: "Art Studio",
      description: "Painting and drawing.",
      subject: "Art",
      grades: "Grades K to 2",
      schedule: "Wednesdays 9:00 to 10:00 AM",
      dates: "Jan 14 to May 20",
      price: "$25 per class",
      billing: "Billed monthly",
      registrationFee: null,
      isFull: true,
    },
  ],
  invoicing: true,
};

// settings/website as the Firestore REST API returns it: the hours Jackie saved in the kiosk.
// Friday differs from the site's built-in hours so tests can tell which one is showing.
const day = (d, status, opens = null, closes = null) => ({
  mapValue: {
    fields: {
      day: { stringValue: d },
      status: { stringValue: status },
      opens: opens ? { stringValue: opens } : { nullValue: null },
      closes: closes ? { stringValue: closes } : { nullValue: null },
    },
  },
});
const str = (v) => (v === null ? { nullValue: null } : { stringValue: v });
const calendarEvent = (start, end, label, kind) => ({
  mapValue: { fields: { start: str(start), end: str(end), label: str(label), kind: str(kind) } },
});

const pairs = (rows) => ({
  arrayValue: { values: rows.map(([label, value]) => ({ mapValue: { fields: { label: str(label), value: str(value) } } })) },
});
const summerProgram = ({ title, dates, description, times, prices, note }) => ({
  mapValue: {
    fields: { title: str(title), dates: str(dates), description: str(description), times: pairs(times), prices: pairs(prices), note: str(note) },
  },
});

export const kioskPricesInCents = {
  tutoringHourlyLow: 7500,
  tutoringHourlyHigh: 12000,
  tutoringWeeklyMonthly: 36000,
  apexMonthly: 190000,
  apexAnnual: 1900000,
  apexAcademics: 145000,
  apexWorkshops: 65000,
  earlyLearnersCore: 62500,
  earlyLearnersMonday: 25000,
  registrationNew: 16000,
  registrationReturning: 7500,
  registrationEnrichment: 7500,
  homeschool: {
    A: [54000, 69000, 99900, 128000, 159900, 189900],
    B: [81600, 105000, 139900, 172800, 199900, 255000],
    C: [132000, 176000, 240000, 299000, 368000, 450000],
    D: [196800, 256000, 380000, 499000, 616000, 760000],
  },
};

export const websiteDoc = {
  name: "projects/demo/databases/(default)/documents/settings/website",
  fields: {
    hours: {
      arrayValue: {
        values: [
          day("mon", "open", "09:00", "18:00"),
          day("tue", "open", "09:00", "18:00"),
          day("wed", "open", "09:00", "18:00"),
          day("thu", "open", "09:00", "18:00"),
          day("fri", "open", "10:00", "14:00"),
          day("sat", "closed"),
          day("sun", "closed"),
        ],
      },
    },
    // A school year Jackie typed into the kiosk, so tests can tell it from the built-in one.
    calendar: {
      mapValue: {
        fields: {
          label: str("2027 to 2028"),
          firstMonth: str("2027-08"),
          events: {
            arrayValue: {
              values: [
                calendarEvent("2027-08-04", null, "First day of school", "first"),
                calendarEvent("2027-11-11", null, "Veterans Day", "holiday"),
                calendarEvent("2027-12-20", "2028-01-03", "Winter break", "break"),
                calendarEvent("2028-05-26", null, "Last day of school", "last"),
              ],
            },
          },
        },
      },
    },
    // Two summer programs Jackie listed in the kiosk; the second has no prices yet.
    summer: {
      mapValue: {
        fields: {
          year: { integerValue: "2027" },
          intro: str(""),
          programs: {
            arrayValue: {
              values: [
                summerProgram({
                  title: "Back-to-School Boot Camp",
                  dates: "July 19 to 23 and July 26 to 30",
                  description: "Reading, math and language arts, so students start the year ready.",
                  times: [["Morning session", "9:30 AM to noon"]],
                  prices: [["One week", "$195"], ["Both weeks", "$360"]],
                  note: "Spots are limited.",
                }),
                summerProgram({ title: "Robotics Week", dates: "June 21 to 25", description: "", times: [], prices: [], note: "" }),
              ],
            },
          },
        },
      },
    },
    // Prices Jackie saved in the kiosk, in cents. A few differ from the built-in ones so tests can
    // tell which are showing: APEX $1,900, tutoring from $75, Early Learners $625, Level A 24 hours
    // $540, new-student registration $160.
    prices: {
      mapValue: {
        fields: Object.fromEntries(
          Object.entries(kioskPricesInCents).map(([k, v]) => [
            k,
            k === "homeschool"
              ? {
                  mapValue: {
                    fields: Object.fromEntries(
                      Object.entries(v).map(([level, row]) => [
                        level,
                        { arrayValue: { values: row.map((c) => ({ integerValue: String(c) })) } },
                      ])
                    ),
                  },
                }
              : { integerValue: String(v) },
          ])
        ),
      },
    },
  },
};
