package com.pocketdevlab.app.linux;

import org.json.JSONObject;

/** Delivers terminal/install events to the WebView on the UI thread. */
public interface EventSink {
    void emit(String event, JSONObject payload);
}
