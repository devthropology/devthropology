import { expect, it } from "vitest";
import { readApiConfig } from "./apiConfig.ts";
import { resolveDatabaseUrl } from "./repository/sqlClient.ts";

const required = {
  DATABASE_URL_PG: "postgresql://localhost/example",
  AUTH_PASSWORD_PEPPER: "test-only",
};

it("accepts both Postgres URL schemes and does not require optional integrations", () => {
  expect(readApiConfig(required).port).toBe(8000);
  expect(readApiConfig({ ...required, DATABASE_URL_PG: "postgres://localhost/example" }).port).toBe(
    8000,
  );
});

it("prefers explicit CLI database targets and never borrows migration credentials", () => {
  const override = "postgres://localhost/override";
  expect(resolveDatabaseUrl(required, override)).toBe(override);
  expect(resolveDatabaseUrl(required, "")).toBe("");
  expect(resolveDatabaseUrl({ DATABASE_URL_PG_DBMATE: override })).toBeUndefined();
});

it("prefers BACKEND_PORT, then the platform PORT, ignoring blank overrides", () => {
  expect(readApiConfig({ ...required, BACKEND_PORT: "8002", PORT: "8080" }).port).toBe(8002);
  expect(readApiConfig({ ...required, BACKEND_PORT: "", PORT: "8080" }).port).toBe(8080);
});

it("reports all invalid names together without including their values", () => {
  expect(() =>
    readApiConfig({ DATABASE_URL_PG: "private-value", AUTH_PASSWORD_PEPPER: " ", PORT: "65536" }),
  ).toThrow(/^Missing or invalid API configuration: DATABASE_URL_PG, AUTH_PASSWORD_PEPPER, PORT$/);
  expect(() => readApiConfig({ ...required, BACKEND_PORT: "bad", PORT: "8080" })).toThrow(
    /^Missing or invalid API configuration: BACKEND_PORT$/,
  );
});
