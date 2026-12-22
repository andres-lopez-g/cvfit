"use strict";

/**
 * Stub minimal de AWS SDK para tests/eval offline.
 * Se instala ANTES de requerir lambda/index.js.
 */

const Module = require("node:module");

const state = {
  bedrockQueue: [],
  statsPoints: [],
  bedrockInputs: [],
  cloudwatchInputs: [],
};

class BedrockRuntimeClient {
  async send(command) {
    state.bedrockInputs.push(command.input);
    if (state.bedrockQueue.length === 0) {
      throw new Error("NO_FAKE_BEDROCK_RESPONSE");
    }
    const next = state.bedrockQueue.shift();
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next(command.input) : next;
  }
}

class CloudWatchClient {
  async send(command) {
    state.cloudwatchInputs.push(command.input);
    return { Datapoints: state.statsPoints };
  }
}

class ConverseCommand {
  constructor(input) {
    this.input = input;
  }
}

class GetMetricStatisticsCommand {
  constructor(input) {
    this.input = input;
  }
}

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "@aws-sdk/client-bedrock-runtime") {
    return { BedrockRuntimeClient, ConverseCommand };
  }
  if (request === "@aws-sdk/client-cloudwatch") {
    return {
      CloudWatchClient,
      GetMetricStatisticsCommand,
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

function bedrockResponse(payload, usage = { inputTokens: 100, outputTokens: 50 }) {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload);
  return {
    output: { message: { content: [{ text }] } },
    usage,
  };
}

function modelError(name, message = name) {
  const err = new Error(message);
  err.name = name;
  return err;
}

function reset() {
  state.bedrockQueue.length = 0;
  state.statsPoints.length = 0;
  state.bedrockInputs.length = 0;
  state.cloudwatchInputs.length = 0;
}

module.exports = { state, bedrockResponse, modelError, reset };
