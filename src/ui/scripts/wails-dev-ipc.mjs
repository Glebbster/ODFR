// Used only by the browser IPC runtime built by wails-dev.cjs.
export function createIPCBridge() {
    let socket;
    let startupMessages = [];

    function rejectCall(callbackID) {
        const runtime = window.wails;
        if (runtime?.callbacks[callbackID]) {
            // Let Wails remove the callback and clear its timeout before rejecting.
            runtime.Callback(JSON.stringify({
                callbackid: callbackID,
                error: 'Wails dev IPC is disconnected',
            }));
        }
    }

    function rejectPendingCalls() {
        for (const id of Object.keys(window.wails?.callbacks ?? {})) {
            rejectCall(id);
        }
    }

    const startupDeadline = setTimeout(() => {
        startupMessages = null;
        rejectPendingCalls();
    }, 10_000);

    function invoke(message) {
        if (socket?.readyState === WebSocket.OPEN) {
            socket.send(message);
        } else if (startupMessages) {
            // Allow bindings issued before the first WebSocket opens to start.
            startupMessages.push(message);
        } else if (message.startsWith('C{') || message.startsWith('c{')) {
            rejectCall(JSON.parse(message.slice(1)).callbackID);
        }
    }

    function connect(transport) {
        socket = transport;
        clearTimeout(startupDeadline);
        const queued = startupMessages;
        startupMessages = null;
        for (const message of queued ?? []) invoke(message);
    }

    function disconnect() {
        socket = undefined;
        // A request sent on the old socket may have reached Go. Reject it
        // locally so the caller can decide whether to try again.
        rejectPendingCalls();
    }

    return { invoke, connect, disconnect };
}
