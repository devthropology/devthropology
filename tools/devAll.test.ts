import { expect, it } from "vitest";
import { devPorts } from "./devAll.ts";

it("pairs local ports and lets either override win over the instance", () => {
  expect(devPorts([])).toEqual({ frontend: 3000, backend: 8000 });
  expect(devPorts(["--instance", "2"])).toEqual({ frontend: 3002, backend: 8002 });
  expect(devPorts(["--instance=2", "--frontend-port", "4400"])).toEqual({
    frontend: 4400,
    backend: 8002,
  });
  expect(devPorts(["--frontend-port", "4100", "--backend-port", "9100"])).toEqual({
    frontend: 4100,
    backend: 9100,
  });
});

it.each([
  ["--instance", "1.5"],
  ["--instance", "-1"],
  ["--instance", "1000"],
  ["--frontend-port", "3000abc"],
  ["--backend-port", "65536"],
  ["--frontend-port", "0"],
  ["--backend-port", "3000"],
  ["--unknown", "2000"],
])("rejects invalid options: %s %s", (key, value) => {
  expect(() => devPorts([key, value])).toThrow();
});
