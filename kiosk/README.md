on t# Time Tracker - Tutoring & Teaching Center

A simple, efficient time tracking web application for homeschool and tutoring centers. Track tutoring sessions with students and teaching hours with ease.

## Features

- **Simple PIN-based Authentication** - 4-digit PIN for quick login
- **Clock In/Out System** - Track time for tutoring (with student) or teaching
- **Auto Clock-Out** - Automatically clocks out after 12 hours (or at 11:59 PM, whichever is sooner)
- **Student Management** - Any tutor can add students, all can select from the list
- **Edit with Admin Approval** - All edits require admin PIN and comments
- **Admin Dashboard** - View all entries, edits, and generate reports
- **Email Reports** - Automatic email reports with PDF attachments via Resend
- **CSV Export** - Export data for QuickBooks integration
- **Bi-weekly Pay Periods** - Automatically calculate pay periods
- **Offline Support** - Works offline and syncs when reconnected
- **Mobile Responsive** - Works on all devices

## Technology Stack

- **Frontend**: React + Vite
- **Styling**: Tailwind CSS
- **Database**: Firebase Firestore
- **Email**: Resend API
- **PDF Generation**: jsPDF

## Prerequisites

Before you begin, ensure you have:

- Node.js (v18 or higher)
- npm or yarn
- A Firebase account
- A Resend account (free tier available)

## Setup Instructions

### 1. Clone the Repository

```bash
git clone <your-repo-url>
cd TimeKiosk
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Set Up Firebase

1. Go to [Firebase Console](https://console.firebase.google.com/)
2. Create a new project
3. Enable Firestore Database:
   - Go to Firestore Database
   - Click "Create database"
   - Start in **production mode**
   - Choose your region

4. Get your Firebase configuration:
   - Go to Project Settings > General
   - Scroll down to "Your apps"
   - Click the web icon `</>`
   - Copy the configuration object

5. Update `src/firebase/config.js` with your Firebase credentials:

```javascript
const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT_ID.appspot.com",
  messagingSenderId: "YOUR_MESSAGING_SENDER_ID",
  appId: "YOUR_APP_ID"
};
```

6. Set up Firestore Security Rules:

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    // Allow read/write to all users (internal app)
    match /{document=**} {
      allow read, write: if true;
    }
  }
}
```

**Note:** Since this is an internal app and you're not worried about security, we allow all access. For production, you should add proper security rules.

7. Create Indexes for Firestore (required for queries):

Go to Firestore > Indexes and create these composite indexes:

- Collection: `timeEntries`
  - Fields: `employeeId` (Ascending), `clockOut` (Ascending)

- Collection: `timeEntries`
  - Fields: `employeeId` (Ascending), `clockIn` (Descending)

- Collection: `students`
  - Fields: `isActive` (Ascending), `name` (Ascending)

- Collection: `users`
  - Fields: `pin` (Ascending), `isActive` (Ascending)

- Collection: `users`
  - Fields: `pin` (Ascending), `role` (Ascending), `isActive` (Ascending)

### 4. Set Up Resend for Email

1. Go to [Resend](https://resend.com/)
2. Sign up for a free account
3. Get your API key from [API Keys page](https://resend.com/api-keys)
4. **Important**: the key must come from the Resend account where `kairoslearningsolutions.com` is verified. Emails are sent from `OFFICE.email` (`functions/shared/contact.mjs`). With any other account the kiosk falls back to `onboarding@resend.dev`, which only reaches that account's own email.

### 5. Create Owner Account

1. Start the development server (see below)
2. Create a new account with your name
3. Manually update this account to be an owner:
   - Go to Firebase Console > Firestore
   - Find your user document in the `users` collection
   - Change the `role` field from `"employee"` to `"owner"`
   - This account's PIN will now be the admin PIN

### 6. Configure Admin Settings

1. Login with your owner account
2. Click "Admin Panel"
3. Click "Settings"
4. Enter:
   - **Owner Email**: Where you want to receive reports
   - **Resend API Key**: Your Resend API key

## Running the Application

### Development Mode

```bash
npm run dev
```

The app will be available at `http://localhost:5173`

### Production Build

```bash
npm run build
npm run preview
```

## Deployment

### Deploy to Firebase Hosting

1. Install Firebase CLI:

```bash
npm install -g firebase-tools
```

2. Login to Firebase:

```bash
firebase login
```

3. Initialize Firebase Hosting:

```bash
firebase init hosting
```

- Choose your Firebase project
- Set public directory to: `dist`
- Configure as single-page app: `Yes`
- Don't overwrite index.html

4. Build and deploy:

```bash
npm run build
firebase deploy
```

### Deploy to Vercel

1. Install Vercel CLI:

```bash
npm install -g vercel
```

2. Deploy:

```bash
npm run build
vercel --prod
```

## How It Works

### For Employees

1. **Login**: Enter your 4-digit PIN
2. **Clock In**: Choose "Tutoring" (select student) or "Teaching"
3. **Work**: The timer runs automatically
4. **Clock Out**: Login again and click "Clock Out"
5. **Auto Clock-Out**: If you forget, system clocks you out after 12 hours (or at 11:59 PM, whichever is sooner)
6. **Edit Required**: Next login will require you to verify the auto clock-out with admin PIN

### For Owner/Admin

1. **Login** with your admin PIN
2. **Admin Panel**: Click "Admin Panel" button
3. **View Reports**: See all time entries for current pay period
4. **Send Email**: Click "Send Email Report" to email PDF report
5. **Export CSV**: Export data for QuickBooks
6. **Settings**: Configure email and API keys

### Pay Periods

- **Bi-weekly**: Every 2 weeks starting Monday
- **Automatic**: System calculates current pay period
- **Reports**: Generate reports for current or past pay periods

## Data Structure

### Users Collection

```javascript
{
  name: "John Doe",
  pin: "1234",
  role: "employee" | "owner",
  isActive: true,
  createdAt: "ISO timestamp"
}
```

### Students Collection

```javascript
{
  name: "Student Name",
  addedBy: "userId",
  isActive: true,
  createdAt: "ISO timestamp"
}
```

### Time Entries Collection

```javascript
{
  employeeId: "userId",
  employeeName: "John Doe",
  type: "tutoring" | "teaching",
  studentId: "studentId" | null,
  studentName: "Student Name" | null,
  clockIn: "ISO timestamp",
  clockOut: "ISO timestamp" | null,
  totalHours: 0,          // hours to pay, exact to 0.01
  billedHours: 0 | null,  // tutoring only: hours to bill, 15 minute steps rounded down
  payPeriodId: "2024-01-01",
  isAutoClockOut: false,
  edits: [
    {
      timestamp: "ISO timestamp",
      editedBy: "Admin Name",
      comment: "Reason for edit",
      changes: { /* changed fields */ }
    }
  ],
  createdAt: "ISO timestamp"
}
```

### Settings Collection

```javascript
{
  ownerEmail: "owner@example.com",
  resendApiKey: "re_...",
  payPeriodType: "biweekly"
}
```

## Troubleshooting

### Firebase Errors

- **Permission Denied**: Check Firestore security rules
- **Missing Index**: Create the required composite indexes (see setup step 3.7)

### Email Not Sending

- Verify Resend API key in settings
- Check that owner email is configured
- Look at browser console for error messages
- For production, verify your sending domain in Resend

### Auto Clock-Out Not Working

- System checks for 8+ hours when loading active entries
- Refresh the page to trigger the check

### Offline Mode

- App stores user data in localStorage as backup
- When Firebase is unavailable, it falls back to local data
- Sync will happen when connection is restored

## Future Enhancements

Based on your requirements, planned features include:

- Hourly rates management for employees
- Notes field on time entries
- Calendar view of days worked
- Pay period overview on dashboard
- Mobile app (future)
- Full QuickBooks integration
- Advanced analytics

## Support

For issues or questions, please create an issue in the GitHub repository.

## License

This project is proprietary software for internal use.
