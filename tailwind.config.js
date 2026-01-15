/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        kairos: {
          light: '#8fbc3f',
          DEFAULT: '#6b8e23',
          dark: '#4e6b35',
          darker: '#3d5429',
        }
      }
    },
  },
  plugins: [],
}
