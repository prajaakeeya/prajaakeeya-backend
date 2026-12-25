import { fromInstanceMetadata } from "@smithy/credential-provider-imds";
import "reflect-metadata";
import { S3Client } from "@aws-sdk/client-s3";
import { S3Service } from "./s3.service";
import { validate } from "../../config/env.validation";

jest.mock("@aws-sdk/client-s3", () => ({
  ...jest.requireActual("@aws-sdk/client-s3"),
  S3Client: jest.fn().mockImplementation(() => ({})),
}));

jest.mock("@smithy/credential-provider-imds", () => ({
  fromInstanceMetadata: jest.fn(() => async () => ({
    accessKeyId: "role",
    secretAccessKey: "role",
  })),
}));
const makeService = (cfg: Record<string, string | undefined>) =>
  new S3Service({ get: (key: string) => cfg[key] } as any);

describe("S3 credentials", () => {
  beforeEach(() => jest.clearAllMocks());
  it("uses EC2 instance metadata when the pair is absent", () => {
    makeService({});
    expect(S3Client).toHaveBeenCalledWith({
      region: "ap-south-1",
      credentials: (fromInstanceMetadata as jest.Mock).mock.results[0].value,
    });
  });
  it("keeps an explicitly configured pair", () => {
    makeService({ AWS_ACCESS_KEY_ID: "id", AWS_SECRET_ACCESS_KEY: "secret" });
    expect(fromInstanceMetadata).not.toHaveBeenCalled();
    expect(S3Client).toHaveBeenCalledWith({
      region: "ap-south-1",
      credentials: { accessKeyId: "id", secretAccessKey: "secret" },
    });
  });
  it.each([{ AWS_ACCESS_KEY_ID: "id" }, { AWS_SECRET_ACCESS_KEY: "secret" }])(
    "rejects a partial pair",
    (cfg) => {
      expect(() => makeService(cfg)).toThrow("must be set together");
      expect(S3Client).not.toHaveBeenCalled();
    },
  );
});

describe("AWS environment validation", () => {
  const base = {
    DATABASE_URL: "test",
    JWT_SECRET: "test",
    AWS_S3_BUCKET_NAME: "test",
    AWS_REGION: "ap-south-1",
  };
  it("accepts absent or complete credentials", () => {
    expect(() => validate(base)).not.toThrow();
    expect(() =>
      validate({
        ...base,
        AWS_ACCESS_KEY_ID: "id",
        AWS_SECRET_ACCESS_KEY: "secret",
      }),
    ).not.toThrow();
  });
  it("rejects empty credentials", () => {
    expect(() =>
      validate({ ...base, AWS_ACCESS_KEY_ID: "", AWS_SECRET_ACCESS_KEY: "" }),
    ).toThrow();
  });
});
