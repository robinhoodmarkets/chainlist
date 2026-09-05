import { useQueries } from "@tanstack/react-query";
import axios from "axios";

const refetchInterval = 60_000;

// Every probe needs a deadline. axios defaults to `timeout: 0` (wait forever)
// and a WebSocket that is black-holed by a firewall emits neither `open` nor
// `error`, so an unresponsive endpoint used to leave its query pending for the
// lifetime of the page: react-query does not start a second fetch for a key
// that is still in flight, so `refetchInterval` never recovered the row and the
// spinner span forever. 10s is far above the ~50-500ms a healthy
// `eth_getBlockByNumber` takes, so a timeout here means "effectively dead".
//
// Exported because pages/chain/[chain].js probes the same endpoints with the same
// JSON-RPC call to fill the Block Gas Limit cell, and had no deadline at all. One
// constant, so the two probes cannot drift apart.
export const REQUEST_TIMEOUT_MS = 10_000;

// A wss:// or ws:// endpoint must be probed over a WebSocket, not with an HTTP
// POST. `includes("wss://")` missed the plain-ws endpoint that ships in the
// chain registry (constants/additionalChainRegistry/chainid-1919.js), so that
// row was handed to axios, failed, and rendered as permanently unreachable.
//
// Exported because components/RPCList/index.js needs the same predicate to decide
// whether to offer the "Add to wallet" button: wallet_addEthereumChain only
// accepts HTTP(S) endpoints, and that call site had its own copy of the same
// `includes("wss://")` test with the same blind spot. One anchored,
// case-insensitive definition, used by both.
export const isWebSocketUrl = (url) => /^wss?:\/\//i.test(url);

export const rpcBody = JSON.stringify({
  jsonrpc: "2.0",
  method: "eth_getBlockByNumber",
  params: ["latest", false],
  id: 1,
});

const fetchChain = async (baseURL) => {
  if (baseURL.includes("API_KEY")) return null;
  try {
    let API = axios.create({
      baseURL,
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        "Content-Type": "application/json",
      },
    });

    API.interceptors.request.use(function (request) {
      request.requestStart = Date.now();
      return request;
    });

    API.interceptors.response.use(
      function (response) {
        response.latency = Date.now() - response.config.requestStart;
        return response;
      },
      function (error) {
        if (error.response) {
          error.response.latency = null;
        }

        return Promise.reject(error);
      },
    );

    let { data, latency } = await API.post("", rpcBody);

    return { ...data, latency };
  } catch (error) {
    // Returning null rather than rethrowing is intentional and is the contract
    // the RPC table relies on: an unreachable endpoint has to render as "no
    // data" for that one row instead of failing the whole list. The error object
    // itself carries nothing the UI can show, so it is deliberately dropped.
    return null;
  }
};

const formatData = (url, data) => {
  let height = data?.result?.number ?? null;
  let latency = data?.latency ?? null;
  if (height) {
    // `number` is a hex quantity string ("0x10f2c") per the JSON-RPC spec.
    // Number() parses that and a plain numeric reply equally well. The previous
    // `height.toString(16)` was a no-op on a string -- String.prototype.toString
    // ignores its radix argument -- and the following parseInt(_, 16) only
    // happened to work because parseInt tolerates a "0x" prefix at radix 16; a
    // decimal string reply was silently reinterpreted as hex. An unparseable
    // reply now collapses to null instead of rendering NaN in the table.
    const parsedHeight = Number(height);
    height = Number.isFinite(parsedHeight) ? parsedHeight : null;
  } else {
    latency = null;
  }
  return { url, height, latency };
};

// Plain factories, not hooks. They used to call useCallback, while being invoked
// from inside `urls.map(...)` in useRPCData -- so the number of hook calls and
// which branch was taken both depended on the RPC list. That breaks the Rules of
// Hooks: React matches hooks positionally, so adding, removing or reordering an
// RPC shifted every later memo cell by one slot. With `[]` as the dependency
// array each `select` was also frozen to the URL that occupied its slot on the
// very first render, so once the table sorted itself by latency or height the
// rows reported heights under the wrong URL. `formatData` is a couple of
// property reads, so recreating `select` per render costs nothing measurable.
const createHttpQuery = (url) => {
  return {
    queryKey: [url],
    queryFn: () => fetchChain(url),
    refetchInterval,
    select: (data) => formatData(url, data),
  };
};

// One connect attempt with cleanup on every exit path.
//
// The previous implementation never called socket.close(), so a socket was
// leaked on success, on error, and again on every 60s refetch -- a chain page
// with several wss endpoints kept opening connections until the browser's
// per-host limit was reached. It also only settled from `message` and `error`,
// so a server that closed the connection without an error event, or a firewall
// that silently dropped the handshake, left the promise pending forever and the
// table row stuck in its loading state.
const fetchWssChain = async (baseURL) => {
  let socket;

  try {
    return await new Promise((resolve, reject) => {
      let settled = false;
      let timer;
      let requestStart;

      const finish = (settle, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          // close() is valid while CONNECTING or OPEN and a no-op once CLOSING
          // or CLOSED, so no readyState check is needed.
          socket?.close();
        } catch {
          // The probe result is already decided; a failure to close cleanly is
          // not something the caller can act on.
        }
        settle(value);
      };

      // Constructed before the timer is armed: `new WebSocket` throws
      // synchronously on a malformed URL, and rejecting from the executor at
      // that point must not leave a pending timer behind.
      socket = new WebSocket(baseURL);

      timer = setTimeout(
        () => finish(reject, new Error(`WebSocket probe of ${baseURL} timed out after ${REQUEST_TIMEOUT_MS}ms`)),
        REQUEST_TIMEOUT_MS,
      );

      socket.onopen = () => {
        requestStart = Date.now();
        socket.send(rpcBody);
      };

      socket.onmessage = (event) => {
        const latency = Date.now() - requestStart;
        // JSON.parse throws on a malformed frame. This callback is invoked by the
        // socket rather than from the awaited promise, so an uncaught throw here
        // would escape as a global error instead of a failed probe.
        try {
          finish(resolve, { ...JSON.parse(event.data), latency });
        } catch (error) {
          finish(reject, error);
        }
      };

      socket.onerror = (event) => finish(reject, event);

      socket.onclose = () => finish(reject, new Error(`WebSocket to ${baseURL} closed before replying`));
    });
  } catch (error) {
    // Same contract as fetchChain: an unreachable endpoint is one empty row.
    return null;
  }
};

const createSocketQuery = (url) => {
  return {
    queryKey: [url],
    queryFn: () => fetchWssChain(url),
    select: (data) => formatData(url, data),
    refetchInterval,
  };
};

const useRPCData = (urls) => {
  // Neither factory calls a hook now, so mapping over a list whose length and
  // ordering change between renders no longer shifts React's hook slots.
  const queries = urls?.map(({ url }) => (isWebSocketUrl(url) ? createSocketQuery(url) : createHttpQuery(url))) ?? [];

  return useQueries({ queries });
};

export default useRPCData;
