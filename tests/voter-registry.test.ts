// tests/voter-registry-v2.test.ts
import { describe, it, expect, beforeEach } from "vitest";

const ERR_NOT_AUTHORIZED = 100;
const ERR_ALREADY_REGISTERED = 101;
const ERR_NOT_REGISTERED = 102;
const ERR_INVALID_DID_HASH = 103;
const ERR_DID_COLLISION = 104;
const ERR_VOTER_BANNED = 105;
const ERR_INVALID_METADATA = 106;
const ERR_INVALID_PROOF_TIMESTAMP = 108;
const ERR_ELECTION_BIT_OUT_OF_RANGE = 109;

interface Voter {
  status: number;
  registeredAt: bigint;
  registeredBy: string;
  electionBits: bigint;
  metadataUri: string | null;
  proofTimestamp: bigint;
  updatedAt: bigint;
}

class VoterRegistryMock {
  state = {
    owner: "ST1OWNER",
    nonce: 0,
    maxElections: 256,
    voters: new Map<string, Voter>(),
    didToHash: new Map<string, string>(),
    electionNames: new Map<number, string>(),
  };
  blockHeight = 1000n;
  caller = "ST1VOTER";

  reset() {
    this.state = {
      owner: "ST1OWNER",
      nonce: 0,
      maxElections: 256,
      voters: new Map(),
      didToHash: new Map(),
      electionNames: new Map(),
    };
    this.blockHeight = 1000n;
    this.caller = "ST1VOTER";
  }

  registerVoter(
    didHash: Buffer,
    metadataUri: string | null,
    proofTimestamp: number
  ) {
    const key = didHash.toString("hex");
    if (didHash.length !== 32 || didHash.every((b) => b === 0))
      return { ok: false, value: ERR_INVALID_DID_HASH };
    if (this.state.voters.has(key))
      return { ok: false, value: ERR_ALREADY_REGISTERED };
    if (this.state.didToHash.has(this.caller))
      return { ok: false, value: ERR_DID_COLLISION };
    if (
      metadataUri !== null &&
      (metadataUri.length === 0 || metadataUri.length > 256)
    )
      return { ok: false, value: ERR_INVALID_METADATA };
    if (proofTimestamp <= 0)
      return { ok: false, value: ERR_INVALID_PROOF_TIMESTAMP };

    this.state.voters.set(key, {
      status: 1,
      registeredAt: this.blockHeight,
      registeredBy: this.caller,
      electionBits: 0n,
      metadataUri,
      proofTimestamp: BigInt(proofTimestamp),
      updatedAt: this.blockHeight,
    });
    this.state.didToHash.set(this.caller, key);
    this.state.nonce++;
    return { ok: true, value: true };
  }

  getVoter(didHash: Buffer): Voter | null {
    return this.state.voters.get(didHash.toString("hex")) ?? null;
  }

  isRegistered(didHash: Buffer): boolean {
    return this.state.voters.has(didHash.toString("hex"));
  }

  isActive(didHash: Buffer): boolean {
    const v = this.state.voters.get(didHash.toString("hex"));
    return v?.status === 1;
  }

  updateMetadata(didHash: Buffer, newMetadata: string | null) {
    const key = didHash.toString("hex");
    const voter = this.state.voters.get(key);
    if (!voter) return { ok: false, value: ERR_NOT_REGISTERED };
    if (this.state.didToHash.get(this.caller) !== key)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (voter.status !== 1) return { ok: false, value: ERR_VOTER_BANNED };
    if (
      newMetadata !== null &&
      (newMetadata.length === 0 || newMetadata.length > 256)
    )
      return { ok: false, value: ERR_INVALID_METADATA };

    voter.metadataUri = newMetadata;
    voter.updatedAt = this.blockHeight;
    return { ok: true, value: true };
  }

  markVoted(didHash: Buffer, electionId: number) {
    const key = didHash.toString("hex");
    const voter = this.state.voters.get(key);
    if (!voter) return { ok: false, value: ERR_NOT_REGISTERED };
    if (voter.status !== 1) return { ok: false, value: ERR_VOTER_BANNED };
    if (electionId >= this.state.maxElections)
      return { ok: false, value: ERR_ELECTION_BIT_OUT_OF_RANGE };
    const bit = 1n << BigInt(electionId);
    if ((voter.electionBits & bit) !== 0n)
      return { ok: false, value: ERR_ALREADY_REGISTERED };

    voter.electionBits |= bit;
    voter.updatedAt = this.blockHeight;
    return { ok: true, value: true };
  }

  banVoter(didHash: Buffer) {
    if (this.caller !== this.state.owner)
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    const key = didHash.toString("hex");
    const voter = this.state.voters.get(key);
    if (!voter) return { ok: false, value: ERR_NOT_REGISTERED };
    voter.status = 2;
    voter.updatedAt = this.blockHeight;
    return { ok: true, value: true };
  }
}

describe("VoterRegistryV2", () => {
  let registry: VoterRegistryMock;

  beforeEach(() => {
    registry = new VoterRegistryMock();
    registry.reset();
  });

  it("registers a valid voter", () => {
    const did = Buffer.from("a".repeat(64), "hex");
    const result = registry.registerVoter(did, "ipfs://abc123", 1234567890);
    expect(result.ok).toBe(true);
    expect(registry.isRegistered(did)).toBe(true);
    expect(registry.isActive(did)).toBe(true);
  });

  it("rejects zero hash", () => {
    const result = registry.registerVoter(Buffer.alloc(32), null, 1234567890);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_DID_HASH);
  });

  it("rejects duplicate DID hash", () => {
    const did = Buffer.from("b".repeat(64), "hex");
    registry.registerVoter(did, null, 1234567890);
    const result = registry.registerVoter(did, null, 1234567890);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ALREADY_REGISTERED);
  });

  it("updates metadata successfully", () => {
    const did = Buffer.from("e".repeat(64), "hex");
    registry.registerVoter(did, "old", 1234567890);
    const result = registry.updateMetadata(did, "new-ipfs://xyz");
    expect(result.ok).toBe(true);
    const voter = registry.getVoter(did);
    expect(voter?.metadataUri).toBe("new-ipfs://xyz");
  });

  it("marks vote in election", () => {
    const did = Buffer.from("f".repeat(64), "hex");
    registry.registerVoter(did, null, 1234567890);
    const result = registry.markVoted(did, 0);
    expect(result.ok).toBe(true);
    expect(registry.getVoter(did)?.electionBits).toBe(1n);
  });

  it("rejects ban by non-owner", () => {
    const did = Buffer.from("i".repeat(64), "hex");
    registry.registerVoter(did, null, 1234567890);
    const result = registry.banVoter(did);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("increments nonce on registration", () => {
    const did1 = Buffer.from("1".repeat(64), "hex");
    const did2 = Buffer.from("2".repeat(64), "hex");
    registry.registerVoter(did1, null, 1234567890);
    const nonce1 = registry.state.nonce;
    registry.caller = "ST2VOTER";
    registry.registerVoter(did2, null, 1234567890);
    expect(registry.state.nonce).toBe(nonce1 + 1);
  });
});
