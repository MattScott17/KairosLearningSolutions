import { colors } from './functions/shared/colors.mjs';

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        kairos: { light: colors.brandLight, DEFAULT: colors.brand, dark: colors.brandDark }
      }
    },
  },
  plugins: [],
}
