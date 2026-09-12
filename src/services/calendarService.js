import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';
import { getCurrentDeviceId } from './authService';

// calendarEvents/calendarEventSeries have no direct client read/write
// access (firestore.rules) — they mirror leads data, so every operation
// goes through one of these callables instead of a Firestore SDK call.
const listCalendarEventsCallable = httpsCallable(functions, 'listCalendarEvents');
const createCalendarEventCallable = httpsCallable(functions, 'createCalendarEvent');
const updateCalendarEventCallable = httpsCallable(functions, 'updateCalendarEvent');
const deleteCalendarEventCallable = httpsCallable(functions, 'deleteCalendarEvent');
const reserveEventRoomSlotCallable = httpsCallable(functions, 'reserveEventRoomSlot');

// Matches leadsService.js's authArgs shape exactly — any logged-in user
// (not gated to owner client-side; each callable enforces its own
// authorization server-side via getAuthorizedOwner or getAuthorizedStaff).
const authArgs = (currentUser) => ({
  ownerUserId: currentUser?.id || null,
  deviceId: currentUser ? getCurrentDeviceId() : null
});

export const listCalendarEvents = async (currentUser) => {
  const response = await listCalendarEventsCallable(authArgs(currentUser));
  return response.data.events || [];
};

export const createCalendarEvent = async (fields, currentUser) => {
  const response = await createCalendarEventCallable({ ...fields, ...authArgs(currentUser) });
  return response.data;
};

export const updateCalendarEvent = async (eventId, scope, fields, currentUser) => {
  const response = await updateCalendarEventCallable({ eventId, scope, ...fields, ...authArgs(currentUser) });
  return response.data;
};

export const deleteCalendarEvent = async (eventId, scope, currentUser) => {
  const response = await deleteCalendarEventCallable({ eventId, scope, ...authArgs(currentUser) });
  return response.data;
};

export const reserveEventRoomSlot = async ({ eventId, roomId, date, startHour, endHour }, currentUser) => {
  const response = await reserveEventRoomSlotCallable({ eventId, roomId, date, startHour, endHour, ...authArgs(currentUser) });
  return response.data;
};

// Canceling a room reservation made from the calendar reuses
// roomsService.js's cancelRoomReservation directly — the same Cloud
// Function, same wrapper, no separate binding here.
