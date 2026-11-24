import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "node",
          environment: "node",
          include: ["src/publish/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "web",
          environment: "jsdom",
          setupFiles: ["./src/test/setup.ts"],
          include: [
            "src/App.test.ts",
            "src/components/**/*.test.tsx",
            "src/publish/**/*.test.tsx",
            "src/local/**/*.test.ts",
          ],
        },
      },
    ],
  },
});
