import { isAdmin } from '../../services/authService';

// Every place the staff screen can go, once. The side menu and the phone's
// bottom bar both draw this list. `view` items switch the screen in place;
// `go` items call the handler of that name to leave it.
const card = <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />;
const cardLine = <line x1="3" y1="10" x2="21" y2="10" />;

const NAV_ITEMS = [
  {
    view: 'clockIn',
    phoneOnly: true,
    shortLabel: 'Clock',
    alsoCurrentOn: 'studentSelect',
    icon: <><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></>
  },
  {
    view: 'payPeriod',
    label: 'View Pay Period',
    shortLabel: 'Pay',
    icon: <>{card}<line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" />{cardLine}</>
  },
  {
    view: 'calendar',
    label: 'View Calendar',
    shortLabel: 'Calendar',
    icon: <>{card}{cardLine}<line x1="10" y1="4" x2="10" y2="22" /></>
  },
  {
    view: 'floorplan',
    label: 'Room Availability',
    shortLabel: 'Rooms',
    icon: <><path d="M3 7h18" /><path d="M6 3h12" /><path d="M6 11h12" /><path d="M10 15h8" /><path d="M10 19h8" /><path d="M6 15v4" /></>
  },
  {
    go: 'onViewSchedule',
    label: 'Company Schedule',
    shortLabel: 'Schedule',
    icon: <>{card}{cardLine}<circle cx="8" cy="15" r="1.5" /><circle cx="16" cy="15" r="1.5" /></>
  },
  {
    view: 'availability',
    only: (user) => user.isTutor,
    label: 'My Availability',
    shortLabel: 'Avail.',
    icon: <>{card}{cardLine}<line x1="8" y1="14" x2="8" y2="14" strokeLinecap="round" /><line x1="12" y1="14" x2="12" y2="14" strokeLinecap="round" /><line x1="16" y1="14" x2="16" y2="14" strokeLinecap="round" /></>
  },
  {
    go: 'onViewAdmin',
    only: isAdmin,
    label: 'Admin Panel',
    shortLabel: 'Admin',
    icon: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></>
  },
  {
    go: 'onViewClientIntake',
    only: isAdmin,
    label: 'Client Intake',
    shortLabel: 'Intake',
    icon: <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" />
  }
];

// What this person may see, with whether it is open and what a tap does.
export const navItemsFor = (user, { phone = false, currentView, setCurrentView, ...handlers }) =>
  NAV_ITEMS
    .filter((item) => (phone || !item.phoneOnly) && (!item.only || item.only(user)))
    .map((item) => ({
      key: item.view || item.go,
      label: phone ? item.shortLabel : item.label,
      icon: item.icon,
      current: Boolean(item.view) && (currentView === item.view || currentView === item.alsoCurrentOn),
      onClick: item.view ? () => setCurrentView(item.view) : handlers[item.go]
    }));
