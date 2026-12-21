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
  },
};
