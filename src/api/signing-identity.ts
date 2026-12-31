import { getStatus, getShards, getGenesisBlocks } from "./client";
import type { ApiStatus } from "./types";

const HASH = /^[0-9a-f]{64}$/i;
// Independent reviewed chain identity: rholo#729 deployment record, also pinned
// by RhoGov's src/chain/releases/testnet.json at 880b7ebbdd6a29aafa7ba83adfd030cb1ed6bcfc.
export const TESTNET = {
    endpoint: "https://testnet.rhobot.net",
    networkId: "testnet-b8ff68fc33437e42",
    shardId: "/testnet",
    genesisHash: "b8ff68fc33437e42528a340d8e69b13ccc4fc6be25b6bb8848362d7e77e38919",
} as const;

// Reviewed pre-D-1 Playground only. Retire explicit compatibility as it upgrades.
const PLAYGROUND = {
    endpoint: "https://playground.rhobot.net",
    formerEndpoint: "https://rnodeapi.rhobot.net",
    shardId: "/playground",
    genesisHash: "edd277849ea96848f983d854fa8eb92d942fda2e6b9d4937d4827da423a9f8d9",
    build: "rholo node 0.1.0 (a5259969a7c5673ccdfc5dad97981d0a3607fcf0)",
} as const;

export interface SigningIdentity {
    status: ApiStatus;
    genesisHash: string;
    legacyPlayground: boolean;
}

/** Resolve the selected primary shard before a private key is used. Public
 * Testnet is independently pinned; a local/custom node must prove consistent
 * genesis in both its topology and height-zero block. No missing-field or
 * transport-error downgrade. */
export async function readSigningIdentity(url: string): Promise<SigningIdentity> {
    const endpoint = url.replace(/\/+$/, "");
    const destination = new URL(endpoint);
    if (!["https:", "http:"].includes(destination.protocol) || destination.username || destination.password || destination.search || destination.hash)
        throw new Error("Invalid signing destination.");
    const testnet = endpoint === TESTNET.endpoint;
    if (destination.hostname === "testnet.rhobot.net" && !testnet)
        throw new Error("Testnet signing requires the reviewed HTTPS endpoint.");
    const playground = endpoint === PLAYGROUND.endpoint || endpoint === PLAYGROUND.formerEndpoint;
    const status = await getStatus(endpoint, true);
    if (!status || typeof status.shardId !== "string" || !status.shardId ||
        typeof status.networkId !== "string" || !status.networkId)
        throw new Error("Missing signing chain identity.");
    if ((testnet || status.networkId === TESTNET.networkId) &&
        (status.networkId !== TESTNET.networkId || status.shardId !== TESTNET.shardId))
        throw new Error("Testnet network or shard identity mismatch.");
    const topology = await getShards(endpoint, true);
    const rows = Array.isArray(topology?.shards)
        ? topology.shards.filter(row => row?.shardId === status.shardId) : [];
    if (topology?.primaryShard !== status.shardId || rows.length !== 1 || rows[0].primary !== true)
        throw new Error("Signing requires an unambiguous primary shard.");
    const zero = await getGenesisBlocks(endpoint);
    if (!Array.isArray(zero) || zero.length !== 1 || zero[0]?.blockNumber !== 0 ||
        zero[0].shardId !== status.shardId || typeof zero[0].blockHash !== "string" ||
        !HASH.test(zero[0].blockHash))
        throw new Error("Could not verify the primary shard's genesis block.");
    const genesisHash = zero[0].blockHash.toLowerCase();
    const pinned = testnet || status.networkId === TESTNET.networkId ? TESTNET.genesisHash
        : playground ? PLAYGROUND.genesisHash : undefined;
    if (pinned && genesisHash !== pinned)
        throw new Error("Selected public chain genesis does not match the reviewed identity.");
    if (playground && status.shardId !== PLAYGROUND.shardId)
        throw new Error("Playground shard identity mismatch.");
    const advertised = rows[0].genesisHash;
    const legacyPlayground = playground && status.version?.node === PLAYGROUND.build &&
        advertised === undefined;
    if (!legacyPlayground && (typeof advertised !== "string" || !HASH.test(advertised) ||
        advertised.toLowerCase() !== genesisHash))
        throw new Error("Topology and height-zero genesis must agree before D-1 signing.");
    return { status, genesisHash, legacyPlayground };
}
