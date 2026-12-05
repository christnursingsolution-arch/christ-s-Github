/** @type {import('tailwindcss').Config} */
// CNS-IMS institutional colours: dark green, light green and gold yellow.
// Change them here (and in src/index.css) to re-brand the whole system.
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          950: "#052614",
          900: "#073A20",
          800: "#0B4D2C", // dark green – primary (sidebar, headings)
          700: "#11633A",
          600: "#1A7A48",
          500: "#2E9A5E",
          400: "#5DB97F",
          300: "#94D3A6", // light green – secondary
          200: "#C3E7CC",
          100: "#E4F4E7",
          50: "#F3FAF4",
        },
        gold: {
          700: "#9A7410",
          600: "#C2950F",
          500: "#E0AE12",
          400: "#F2C230", // gold yellow – accents & key buttons
          300: "#F7D669",
          200: "#FBE7A6",
          100: "#FDF4D6",
        },
      },
      fontFamily: {
        sans: ["Inter", "Segoe UI", "Roboto", "Helvetica Neue", "Arial", "sans-serif"],
      },
    },
  },
  plugins: [],
};
