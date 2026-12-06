/** @type {import('tailwindcss').Config} */
// CNS-IMS institutional colours: dark green, light green and gold yellow.
// Change them here (and in src/index.css) to re-brand the whole system.
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          950: "#032203",
          900: "#063306",
          800: "#0A4502", // dark green – from the logo (sidebar, headings)
          700: "#145E10",
          600: "#1F7A1C",
          500: "#2F9A2D",
          400: "#58B956",
          300: "#8FD48B", // light green – secondary
          200: "#C2EABE",
          100: "#E4F6E1",
          50: "#F3FBF2",
        },
        // Public website (Christ Nursing Solutions design)
        site: {
          dark: "#123A22",
          green: "#174A2B",
          mid: "#1E5E36",
          mint: "#F3F8F4",
          line: "#D6E3DA",
          text: "#4A5A51",
          soft: "#D2E4D8",
          orange: "#E2661C",
          gold: "#F2C21B",
          rust: "#B4500F",
          cream: "#FFF6D6",
        },
        gold: {
          700: "#8A7500",
          600: "#B89D00",
          500: "#E0C200",
          400: "#F9DF06", // gold yellow – from the logo (accents & key buttons)
          300: "#FBE95A",
          200: "#FDF29C",
          100: "#FEF9D4",
        },
      },
      fontFamily: {
        sans: ["Inter", "Segoe UI", "Roboto", "Helvetica Neue", "Arial", "sans-serif"],
        display: ["Montserrat", "Inter", "Segoe UI", "Arial", "sans-serif"],
      },
    },
  },
  plugins: [],
};
