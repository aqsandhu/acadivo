/**
 * Boot-time configuration safety (src/config/productionChecks.ts).
 */
import { configProblems, trustProxySetting, type CheckedEnv } from "../../src/config/productionChecks";

const strong = (seed: string) => `${seed}-Zq8Lr3Vx9Kp2Wm7Nt4Bc6Yh1Gf5Jd0Se`;
const good: CheckedEnv = {
  NODE_ENV: "production",
  JWT_ACCESS_SECRET: strong("a"),
  JWT_REFRESH_SECRET: strong("r"),
  JWT_RESET_SECRET: strong("p"),
  ENCRYPTION_KEY: "9f".repeat(32),
  WEB_URL: "https://app.acadivo.pk",
  API_URL: "https://api.acadivo.pk",
  CORS_ORIGINS: "https://admin.acadivo.pk",
  STORAGE_DRIVER: "local",
};

describe("production configuration checks", () => {
  it("accepts a properly configured production environment", () => {
    expect(configProblems(good)).toEqual([]);
  });

  it("refuses default, short or repeated JWT secrets", () => {
    expect(configProblems({ ...good, JWT_ACCESS_SECRET: "change_me_access_secret_64chars_minimum" }).join()).toMatch(/JWT_ACCESS_SECRET is a placeholder/);
    expect(configProblems({ ...good, JWT_REFRESH_SECRET: "short" }).join()).toMatch(/JWT_REFRESH_SECRET is too short/);
    expect(configProblems({ ...good, JWT_RESET_SECRET: "a".repeat(40) }).join()).toMatch(/JWT_RESET_SECRET is not random enough/);
    expect(configProblems({ ...good, JWT_RESET_SECRET: good.JWT_ACCESS_SECRET }).join()).toMatch(/must all be different/);
  });

  it("requires a strong ENCRYPTION_KEY", () => {
    expect(configProblems({ ...good, ENCRYPTION_KEY: undefined }).join()).toMatch(/ENCRYPTION_KEY is required/);
    expect(configProblems({ ...good, ENCRYPTION_KEY: "abc" }).join()).toMatch(/ENCRYPTION_KEY is too short/);
    expect(configProblems({ ...good, ENCRYPTION_KEY: good.JWT_ACCESS_SECRET }).join()).toMatch(/must not reuse a JWT secret/);
  });

  it("accepts secrets a host generates: random 256-bit values in base64 (44 characters), also as ENCRYPTION_KEY", () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { randomBytes } = require("crypto") as typeof import("crypto");
    const gen = () => randomBytes(32).toString("base64");
    for (let i = 0; i < 200; i++) {
      const env = { ...good, JWT_ACCESS_SECRET: gen(), JWT_REFRESH_SECRET: gen(), JWT_RESET_SECRET: gen(), ENCRYPTION_KEY: gen() };
      expect(env.ENCRYPTION_KEY).toHaveLength(44);
      expect(configProblems(env)).toEqual([]);
    }
  });

  it("field encryption works with a base64 key: 256-bit AES key derived with SHA-256, round trip, key-dependent", () => {
    const before = process.env.ENCRYPTION_KEY;
    const load = () => {
      let mod!: typeof import("../../src/utils/crypto");
      jest.isolateModules(() => {
        mod = require("../../src/utils/crypto");
      });
      return mod;
    };
    try {
      process.env.ENCRYPTION_KEY = "B0jrphAPOY7pg92AN0c9MN4yecczLMdwnx4OkA1KFUk="; // the shape of a generated value (not a real key)
      const a = load();
      const boxed = a.encrypt("35202-1234567-1");
      expect(boxed).toMatch(/^enc:v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
      expect(a.decrypt(boxed)).toBe("35202-1234567-1");
      expect(a.encrypt("35202-1234567-1")).not.toBe(boxed); // fresh IV every time
      expect(a.hmacHash("x")).toMatch(/^[a-f0-9]{64}$/);
      process.env.ENCRYPTION_KEY = "C0jrphAPOY7pg92AN0c9MN4yecczLMdwnx4OkA1KFUk=";
      const b = load();
      expect(() => b.decrypt(boxed)).toThrow(); // another key cannot read it (GCM authentication)
      expect(b.hmacHash("x")).not.toBe(a.hmacHash("x"));
    } finally {
      process.env.ENCRYPTION_KEY = before;
    }
  });

  it("requires public https URLs and no wildcard CORS", () => {
    expect(configProblems({ ...good, WEB_URL: "http://localhost:3000" }).join()).toMatch(/WEB_URL points to localhost/);
    expect(configProblems({ ...good, API_URL: "http://api.acadivo.pk" }).join()).toMatch(/API_URL must use https/);
    expect(configProblems({ ...good, CORS_ORIGINS: "*" }).join()).toMatch(/CORS_ORIGINS="\*" is not allowed/);
    expect(configProblems({ ...good, CORS_ORIGINS: "https://ok.pk,http://127.0.0.1:3000" }).join()).toMatch(/127\.0\.0\.1:3000 must be a public https origin/);
  });

  it("is relaxed outside production, but S3 always needs a bucket", () => {
    const dev = { ...good, NODE_ENV: "development", JWT_ACCESS_SECRET: "dev", ENCRYPTION_KEY: undefined, WEB_URL: "http://localhost:3000", CORS_ORIGINS: "*" };
    expect(configProblems(dev)).toEqual([]);
    expect(configProblems({ ...dev, STORAGE_DRIVER: "s3" })).toEqual(["STORAGE_DRIVER=s3 needs S3_BUCKET"]);
    expect(configProblems({ ...dev, STORAGE_DRIVER: "s3", S3_BUCKET: "acadivo" })).toEqual([]);
  });

  it("trust proxy: 1 hop in production by default, never 'trust everyone'", () => {
    expect(trustProxySetting(undefined, "production")).toBe(1);
    expect(trustProxySetting(undefined, "development")).toBe(false);
    expect(trustProxySetting("true", "development")).toBe(1);
    expect(trustProxySetting("false", "production")).toBe(false);
    expect(trustProxySetting("2", "production")).toBe(2);
    expect(trustProxySetting("loopback, 10.0.0.0/8", "production")).toBe("loopback, 10.0.0.0/8");
  });
});
