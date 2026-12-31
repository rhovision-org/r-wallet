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

// Current independently reviewed D-1 Playground: BYOID contracts/deployments.json
// recorded this genesis on 2026-12-24, confirmed by status/topology/block-zero
// reads on 2026-12-31. A chain reset requires a new reviewed pin.
export const PLAYGROUND = {
    endpoint: "https://playground.rhobot.net",
    formerEndpoint: "https://rnodeapi.rhobot.net",
    networkId: "playground",
    shardId: "/playground",
    genesisHash: "04627886594c5fd5a213ef7d0caa6ec85801b32ef24b7be2e9162080d6c82cbe",
} as const;

export interface SigningIdentity {
    status: ApiStatus;
    genesisHash: string;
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
    if (["playground.rhobot.net", "rnodeapi.rhobot.net"].includes(destination.hostname) && !playground)
        throw new Error("Playground signing requires a reviewed HTTPS endpoint.");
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
    if (playground && (status.networkId !== PLAYGROUND.networkId || status.shardId !== PLAYGROUND.shardId))
        throw new Error("Playground network or shard identity mismatch.");
    const advertised = rows[0].genesisHash;
    if (typeof advertised !== "string" || !HASH.test(advertised) ||
        advertised.toLowerCase() !== genesisHash)
        throw new Error("Topology and height-zero genesis must agree before D-1 signing.");
    return { status, genesisHash };
}
