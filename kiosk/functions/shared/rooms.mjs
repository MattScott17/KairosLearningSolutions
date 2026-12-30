// The rooms, and when they can be booked. The server refuses anything outside
// these hours, and the screens only offer what is inside them.
export const OPERATING_HOURS = { start: 7, end: 21 };
export const BOOKING_GRACE_MINUTES = 30;

export const ROOMS = [
  { id: 'big', label: 'Big Room', bookable: true },
  { id: 'room5', label: 'Room 5 - Art Room', bookable: true },
  { id: 'room6', label: 'Storage', bookable: false },
  { id: 'office', label: 'Office Room', bookable: true },
  { id: 'room4', label: 'Room 4 - Tutoring Room', bookable: true },
  { id: 'bath1', label: 'Bathroom', bookable: false },
  { id: 'room3', label: 'Room 3 - Kinder', bookable: true },
  { id: 'bath2', label: 'Bathroom', bookable: false },
  { id: 'room2', label: 'Room 2 - TK Room', bookable: true },
  { id: 'front', label: 'Front Room', bookable: true },
  { id: 'room1', label: 'Room 1 - Play Room', bookable: true }
];
export const BOOKABLE_ROOMS = ROOMS.filter((room) => room.bookable);
