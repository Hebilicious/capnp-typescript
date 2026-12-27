#include <capnp/message.h>
#include <capnp/rpc-twoparty.h>
#include <capnp/serialize-async.h>
#include <capnp/serialize-packed.h>
#include <kj/async-io.h>
#include <kj/debug.h>
#include <kj/io.h>
#include <kj/vector.h>

#include "calculator.capnp.h"
#include "rpc-interop.capnp.h"

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace {

uint32_t readU32Le(const uint8_t* p) {
  return static_cast<uint32_t>(p[0]) |
         (static_cast<uint32_t>(p[1]) << 8) |
         (static_cast<uint32_t>(p[2]) << 16) |
         (static_cast<uint32_t>(p[3]) << 24);
}

class OwnedPackedMessageReader final : public capnp::MessageReader {
public:
  OwnedPackedMessageReader(kj::Array<kj::byte> packedBytes, capnp::ReaderOptions options)
      : capnp::MessageReader(options),
        packed(kj::mv(packedBytes)),
        arrayStream(packed),
        bufferedStream(arrayStream),
        inner(bufferedStream, options) {}

  kj::ArrayPtr<const capnp::word> getSegment(capnp::uint id) override {
    return inner.getSegment(id);
  }

private:
  kj::Array<kj::byte> packed;
  kj::ArrayInputStream arrayStream;
  kj::BufferedInputStreamWrapper bufferedStream;
  capnp::PackedMessageReader inner;
};

class PackedAsyncMessageStream final : public capnp::MessageStream {
public:
  explicit PackedAsyncMessageStream(kj::AsyncIoStream& s) : stream(s) {}

  kj::Promise<kj::Maybe<capnp::MessageReaderAndFds>> tryReadMessage(
      kj::ArrayPtr<kj::AutoCloseFd>,
      capnp::ReaderOptions options = capnp::ReaderOptions(),
      kj::ArrayPtr<capnp::word> = nullptr) override {
    auto state = kj::heap<ReadState>();
    return readNextWord(kj::mv(state), options);
  }

  kj::Promise<void> writeMessage(
      kj::ArrayPtr<const int>,
      kj::ArrayPtr<const kj::ArrayPtr<const capnp::word>> segments) override {
    kj::VectorOutputStream vec;
    capnp::writePackedMessage(vec, segments);
    auto owned = kj::heapArray<kj::byte>(vec.getArray());
    auto ptr = owned.asPtr();
    return stream.write(ptr.begin(), ptr.size()).attach(kj::mv(owned));
  }

  kj::Promise<void> writeMessages(
      kj::ArrayPtr<kj::ArrayPtr<const kj::ArrayPtr<const capnp::word>>> messages) override {
    kj::VectorOutputStream vec;
    for (auto segments : messages) {
      capnp::writePackedMessage(vec, segments);
    }
    auto owned = kj::heapArray<kj::byte>(vec.getArray());
    auto ptr = owned.asPtr();
    return stream.write(ptr.begin(), ptr.size()).attach(kj::mv(owned));
  }

  kj::Maybe<int> getSendBufferSize() override { return nullptr; }

  kj::Promise<void> end() override {
    stream.shutdownWrite();
    return kj::READY_NOW;
  }

  using capnp::MessageStream::tryReadMessage;
  using capnp::MessageStream::writeMessage;

private:
  struct ReadState {
    kj::Vector<kj::byte> rawPacked;
    std::vector<uint8_t> headerBytes;
    size_t headerWords = 0;
    size_t expectedWords = 0;
    size_t unpackedWords = 0;
    bool haveExpected = false;

    void appendUnpackedWord(const uint8_t word[8]) {
      if (!haveExpected) {
        headerBytes.insert(headerBytes.end(), word, word + 8);
        if (headerWords == 0) {
          uint32_t segCountMinusOne = readU32Le(headerBytes.data());
          KJ_REQUIRE(segCountMinusOne < 512, "segment count exceeds 512");
          size_t segCount = static_cast<size_t>(segCountMinusOne) + 1;
          headerWords = (segCount + 2) / 2;
        }
        unpackedWords += 1;
        if (unpackedWords == headerWords) {
          uint32_t segCountMinusOne = readU32Le(headerBytes.data());
          size_t segCount = static_cast<size_t>(segCountMinusOne) + 1;
          size_t totalWords = headerWords;
          for (size_t i = 0; i < segCount; ++i) {
            totalWords += readU32Le(headerBytes.data() + 4 + i * 4);
          }
          expectedWords = totalWords;
          haveExpected = true;
        }
      } else {
        unpackedWords += 1;
      }
    }
  };

  kj::Promise<bool> fillBuffer() {
    bufPos = 0;
    bufEnd = 0;
    return stream.tryRead(buf, 1, sizeof(buf)).then([this](size_t n) {
      bufEnd = n;
      return n > 0;
    });
  }

  kj::Promise<kj::Maybe<kj::byte>> tryReadByte() {
    if (bufPos < bufEnd) {
      return kj::Maybe<kj::byte>(buf[bufPos++]);
    }
    return fillBuffer().then([this](bool got) -> kj::Maybe<kj::byte> {
      if (!got) return nullptr;
      return buf[bufPos++];
    });
  }

  kj::Promise<kj::Array<kj::byte>> readExactBytes(size_t count) {
    auto out = kj::heapArray<kj::byte>(count);
    return readExactInto(kj::mv(out), 0);
  }

  kj::Promise<kj::Array<kj::byte>> readExactInto(kj::Array<kj::byte> out, size_t offset) {
    if (offset == out.size()) return kj::mv(out);
    if (bufPos < bufEnd) {
      size_t take = kj::min(out.size() - offset, bufEnd - bufPos);
      std::memcpy(out.begin() + offset, buf + bufPos, take);
      bufPos += take;
      return readExactInto(kj::mv(out), offset + take);
    }
    return fillBuffer().then([this, out = kj::mv(out), offset](bool got) mutable {
      KJ_REQUIRE(got, "unexpected EOF inside packed Cap'n Proto frame");
      return readExactInto(kj::mv(out), offset);
    });
  }

  kj::Promise<kj::Maybe<capnp::MessageReaderAndFds>> readNextWord(
      kj::Own<ReadState> state, capnp::ReaderOptions options) {
    if (state->haveExpected && state->unpackedWords == state->expectedWords) {
      kj::Own<capnp::MessageReader> reader =
          kj::heap<OwnedPackedMessageReader>(state->rawPacked.releaseAsArray(), options);
      return kj::Maybe<capnp::MessageReaderAndFds>(
          capnp::MessageReaderAndFds{kj::mv(reader), nullptr});
    }

    return tryReadByte().then(
        [this, state = kj::mv(state), options](kj::Maybe<kj::byte> maybeTag) mutable
        -> kj::Promise<kj::Maybe<capnp::MessageReaderAndFds>> {
          KJ_IF_MAYBE(tagPtr, maybeTag) {
            uint8_t tag = *tagPtr;
            state->rawPacked.add(tag);

            if (tag == 0x00) {
              return readExactBytes(1).then(
                  [this, state = kj::mv(state), options](kj::Array<kj::byte> cntBuf) mutable {
                    uint8_t cnt = cntBuf[0];
                    state->rawPacked.add(cnt);
                    size_t zeroWords = static_cast<size_t>(cnt) + 1;
                    uint8_t zero[8] = {0, 0, 0, 0, 0, 0, 0, 0};
                    for (size_t i = 0; i < zeroWords; ++i) {
                      state->appendUnpackedWord(zero);
                    }
                    return readNextWord(kj::mv(state), options);
                  });
            }

            if (tag == 0xff) {
              return readExactBytes(9).then(
                  [this, state = kj::mv(state), options](kj::Array<kj::byte> firstAndCnt) mutable {
                    state->rawPacked.addAll(firstAndCnt);
                    uint8_t firstWord[8];
                    std::memcpy(firstWord, firstAndCnt.begin(), 8);
                    state->appendUnpackedWord(firstWord);
                    size_t extraWords = firstAndCnt[8];
                    if (extraWords == 0) {
                      return readNextWord(kj::mv(state), options);
                    }
                    return readExactBytes(extraWords * 8).then(
                        [this, state = kj::mv(state), options, extraWords](
                            kj::Array<kj::byte> extra) mutable {
                          state->rawPacked.addAll(extra);
                          for (size_t w = 0; w < extraWords; ++w) {
                            state->appendUnpackedWord(extra.begin() + w * 8);
                          }
                          return readNextWord(kj::mv(state), options);
                        });
                  });
            }

            size_t pop = 0;
            for (int b = 0; b < 8; ++b) {
              if ((tag & (1u << b)) != 0) ++pop;
            }
            return readExactBytes(pop).then(
                [this, state = kj::mv(state), options, tag](kj::Array<kj::byte> payload) mutable {
                  state->rawPacked.addAll(payload);
                  uint8_t word[8] = {0, 0, 0, 0, 0, 0, 0, 0};
                  size_t p = 0;
                  for (int b = 0; b < 8; ++b) {
                    if ((tag & (1u << b)) != 0) {
                      word[b] = payload[p++];
                    }
                  }
                  state->appendUnpackedWord(word);
                  return readNextWord(kj::mv(state), options);
                });
          } else {
            if (state->rawPacked.size() == 0) {
              return kj::Maybe<capnp::MessageReaderAndFds>(nullptr);
            }
            KJ_FAIL_REQUIRE("unexpected EOF in packed Cap'n Proto frame");
          }
        });
  }

  kj::AsyncIoStream& stream;
  kj::byte buf[4096];
  size_t bufPos = 0;
  size_t bufEnd = 0;
};

// ---------------- Calculator Server Implementation ----------------

class ValueImpl final : public Calculator::Value::Server {
public:
  explicit ValueImpl(double v) : value(v) {}
  kj::Promise<void> read(ReadContext context) override {
    context.getResults().setValue(value);
    return kj::READY_NOW;
  }

private:
  double value;
};

kj::Promise<double> evaluateImpl(
    Calculator::Expression::Reader expression,
    kj::Maybe<capnp::List<double>::Reader> params = nullptr);

class FunctionImpl final : public Calculator::Function::Server {
public:
  FunctionImpl(uint32_t paramCount, Calculator::Expression::Reader body)
      : paramCount(paramCount) {
    bodyMessage.setRoot(body);
  }

  kj::Promise<void> call(CallContext context) override {
    auto params = context.getParams().getParams();
    KJ_REQUIRE(params.size() == paramCount, "Wrong number of parameters.");
    return evaluateImpl(bodyMessage.getRoot<Calculator::Expression>(), params)
        .then([context](double result) mutable {
          context.getResults().setValue(result);
        });
  }

private:
  uint32_t paramCount;
  capnp::MallocMessageBuilder bodyMessage;
};

class OperatorImpl final : public Calculator::Function::Server {
public:
  explicit OperatorImpl(Calculator::Operator op) : op(op) {}

  kj::Promise<void> call(CallContext context) override {
    auto params = context.getParams().getParams();
    KJ_REQUIRE(params.size() == 2, "Wrong number of parameters.");
    double result = 0;
    switch (op) {
      case Calculator::Operator::ADD: result = params[0] + params[1]; break;
      case Calculator::Operator::SUBTRACT: result = params[0] - params[1]; break;
      case Calculator::Operator::MULTIPLY: result = params[0] * params[1]; break;
      case Calculator::Operator::DIVIDE: result = params[0] / params[1]; break;
    }
    context.getResults().setValue(result);
    return kj::READY_NOW;
  }

private:
  Calculator::Operator op;
};

kj::Promise<double> evaluateImpl(
    Calculator::Expression::Reader expression,
    kj::Maybe<capnp::List<double>::Reader> params) {
  switch (expression.which()) {
    case Calculator::Expression::LITERAL:
      return expression.getLiteral();
    case Calculator::Expression::PREVIOUS_RESULT:
      return expression.getPreviousResult().readRequest().send().then(
          [](capnp::Response<Calculator::Value::ReadResults>&& response) {
            return response.getValue();
          });
    case Calculator::Expression::PARAMETER: {
      KJ_IF_MAYBE(p, params) {
        KJ_REQUIRE(expression.getParameter() < p->size(), "Parameter index out of range.");
        return (*p)[expression.getParameter()];
      } else {
        KJ_FAIL_REQUIRE("Parameter expression outside function.");
      }
    }
    case Calculator::Expression::CALL: {
      auto call = expression.getCall();
      auto func = call.getFunction();
      auto callParams = call.getParams();
      auto paramPromises = kj::heapArrayBuilder<kj::Promise<double>>(callParams.size());
      for (auto param : callParams) {
        paramPromises.add(evaluateImpl(param, params));
      }
      return kj::joinPromises(paramPromises.finish())
          .then([func = kj::mv(func)](kj::Array<double>&& paramValues) mutable {
            auto request = func.callRequest();
            auto p = request.initParams(paramValues.size());
            for (size_t i = 0; i < paramValues.size(); ++i) {
              p.set(i, paramValues[i]);
            }
            return request.send();
          })
          .then([](capnp::Response<Calculator::Function::CallResults>&& response) {
            return response.getValue();
          });
    }
  }
  KJ_FAIL_REQUIRE("Unknown expression type.");
}

class CalculatorImpl final : public Calculator::Server {
public:
  kj::Promise<void> evaluate(EvaluateContext context) override {
    return evaluateImpl(context.getParams().getExpression())
        .then([context](double value) mutable {
          context.getResults().setValue(kj::heap<ValueImpl>(value));
        });
  }

  kj::Promise<void> defFunction(DefFunctionContext context) override {
    auto params = context.getParams();
    context.getResults().setFunc(kj::heap<FunctionImpl>(params.getParamCount(), params.getBody()));
    return kj::READY_NOW;
  }

  kj::Promise<void> getOperator(GetOperatorContext context) override {
    context.getResults().setFunc(kj::heap<OperatorImpl>(context.getParams().getOp()));
    return kj::READY_NOW;
  }

  kj::Promise<void> getWrapped(GetWrappedContext context) override {
    return evaluateImpl(context.getParams().getExpression())
        .then([context](double value) mutable {
          auto wrapped = context.getResults().initWrapped();
          wrapped.setLabel("wrapped");
          wrapped.setValue(kj::heap<ValueImpl>(value));
        });
  }
};

// ---------------- RpcInterop Server Implementation ----------------

struct InteropStats {
  uint32_t activeTracked = 0;
  uint32_t releasedTracked = 0;
  uint32_t canceledHolds = 0;
  std::vector<std::pair<uint32_t, kj::Own<kj::PromiseFulfiller<uint32_t>>>> releaseWaiters;

  void onTrackedReleased() {
    if (activeTracked > 0) --activeTracked;
    ++releasedTracked;
    auto it = releaseWaiters.begin();
    while (it != releaseWaiters.end()) {
      if (releasedTracked >= it->first) {
        it->second->fulfill(kj::cp(releasedTracked));
        it = releaseWaiters.erase(it);
      } else {
        ++it;
      }
    }
  }
};

class TrackedImpl final : public RpcInterop::Tracked::Server {
public:
  explicit TrackedImpl(std::shared_ptr<InteropStats> stats) : stats(std::move(stats)) {
    ++this->stats->activeTracked;
  }

  ~TrackedImpl() noexcept {
    stats->onTrackedReleased();
  }

  kj::Promise<void> ping(PingContext context) override {
    context.getResults().setReply("pong");
    return kj::READY_NOW;
  }

private:
  std::shared_ptr<InteropStats> stats;
};

struct HoldEntry {
  bool started = false;
  bool canceled = false;
  bool completed = false;
  kj::Maybe<kj::Own<kj::PromiseFulfiller<bool>>> holdFulfiller;
  std::vector<kj::Own<kj::PromiseFulfiller<bool>>> startWaiters;
  std::vector<kj::Own<kj::PromiseFulfiller<bool>>> cancelWaiters;
};

class RpcInteropImpl final : public RpcInterop::Server {
public:
  RpcInteropImpl() : stats(std::make_shared<InteropStats>()) {}

  kj::Promise<void> calculator(CalculatorContext context) override {
    context.getResults().setCalc(kj::heap<CalculatorImpl>());
    return kj::READY_NOW;
  }

  kj::Promise<void> fail(FailContext context) override {
    std::string msg = context.getParams().getMessage().cStr();
    return KJ_EXCEPTION(FAILED, msg);
  }

  kj::Promise<void> unimplementedOp(UnimplementedOpContext) override {
    return KJ_EXCEPTION(UNIMPLEMENTED, "unimplementedOp is not implemented");
  }

  kj::Promise<void> hold(HoldContext context) override {
    std::string tag = context.getParams().getTag().cStr();
    auto& entry = holds[tag];
    entry.started = true;
    for (auto& w : entry.startWaiters) {
      w->fulfill(true);
    }
    entry.startWaiters.clear();

    auto paf = kj::newPromiseAndFulfiller<bool>();
    entry.holdFulfiller = kj::mv(paf.fulfiller);

    auto guard = kj::defer([this, tag]() {
      auto it = holds.find(tag);
      if (it != holds.end() && !it->second.completed) {
        it->second.canceled = true;
        it->second.holdFulfiller = nullptr;
        ++stats->canceledHolds;
        for (auto& w : it->second.cancelWaiters) {
          w->fulfill(true);
        }
        it->second.cancelWaiters.clear();
      }
    });

    return paf.promise.then([context, this, tag](bool released) mutable {
      auto it = holds.find(tag);
      if (it != holds.end()) {
        it->second.completed = true;
        it->second.holdFulfiller = nullptr;
      }
      context.getResults().setReleased(released);
    }).attach(kj::mv(guard));
  }

  kj::Promise<void> waitForHold(WaitForHoldContext context) override {
    std::string tag = context.getParams().getTag().cStr();
    auto& entry = holds[tag];
    if (entry.started) {
      context.getResults().setStarted(true);
      return kj::READY_NOW;
    }
    auto paf = kj::newPromiseAndFulfiller<bool>();
    entry.startWaiters.push_back(kj::mv(paf.fulfiller));
    return paf.promise.then([context](bool started) mutable {
      context.getResults().setStarted(started);
    });
  }

  kj::Promise<void> releaseHold(ReleaseHoldContext context) override {
    std::string tag = context.getParams().getTag().cStr();
    auto it = holds.find(tag);
    if (it != holds.end()) {
      KJ_IF_MAYBE(f, it->second.holdFulfiller) {
        it->second.completed = true;
        (*f)->fulfill(true);
        it->second.holdFulfiller = nullptr;
        context.getResults().setOk(true);
        return kj::READY_NOW;
      }
    }
    context.getResults().setOk(false);
    return kj::READY_NOW;
  }

  kj::Promise<void> waitForCanceledHold(WaitForCanceledHoldContext context) override {
    std::string tag = context.getParams().getTag().cStr();
    auto& entry = holds[tag];
    if (entry.canceled) {
      context.getResults().setCanceled(true);
      return kj::READY_NOW;
    }
    auto paf = kj::newPromiseAndFulfiller<bool>();
    entry.cancelWaiters.push_back(kj::mv(paf.fulfiller));
    return paf.promise.then([context](bool canceled) mutable {
      context.getResults().setCanceled(canceled);
    });
  }

  kj::Promise<void> createTracked(CreateTrackedContext context) override {
    context.getResults().setCap(kj::heap<TrackedImpl>(stats));
    return kj::READY_NOW;
  }

  kj::Promise<void> waitForRelease(WaitForReleaseContext context) override {
    uint32_t target = context.getParams().getTargetCount();
    if (stats->releasedTracked >= target) {
      context.getResults().setReleased(stats->releasedTracked);
      return kj::READY_NOW;
    }
    auto paf = kj::newPromiseAndFulfiller<uint32_t>();
    stats->releaseWaiters.emplace_back(target, kj::mv(paf.fulfiller));
    return paf.promise.then([context](uint32_t count) mutable {
      context.getResults().setReleased(count);
    });
  }

  kj::Promise<void> getStats(GetStatsContext context) override {
    auto res = context.getResults();
    res.setActiveTracked(stats->activeTracked);
    res.setReleasedTracked(stats->releasedTracked);
    res.setCanceledHolds(stats->canceledHolds);
    return kj::READY_NOW;
  }

  kj::Promise<void> echoFunction(EchoFunctionContext context) override {
    context.getResults().setFunc(context.getParams().getFunc());
    return kj::READY_NOW;
  }

private:
  std::shared_ptr<InteropStats> stats;
  std::map<std::string, HoldEntry> holds;
};

// ---------------- C++ Client Callback Implementation ----------------

class TriplePlusOneImpl final : public Calculator::Function::Server {
public:
  explicit TriplePlusOneImpl(uint32_t& callCount, bool& released)
      : callCount(callCount), released(released) {}

  ~TriplePlusOneImpl() noexcept {
    released = true;
  }

  kj::Promise<void> call(CallContext context) override {
    auto params = context.getParams().getParams();
    KJ_REQUIRE(params.size() == 1, "Expected 1 parameter.");
    ++callCount;
    context.getResults().setValue(params[0] * 3.0 + 1.0);
    return kj::READY_NOW;
  }

private:
  uint32_t& callCount;
  bool& released;
};

class OrderRecordingFuncImpl final : public Calculator::Function::Server {
public:
  explicit OrderRecordingFuncImpl(std::vector<double>& seen) : seen(seen) {}

  kj::Promise<void> call(CallContext context) override {
    auto params = context.getParams().getParams();
    KJ_REQUIRE(params.size() == 1, "Expected 1 parameter.");
    double x = params[0];
    seen.push_back(x);
    context.getResults().setValue(x * 3.0 + 1.0);
    return kj::READY_NOW;
  }

private:
  std::vector<double>& seen;
};

// ---------------- Server & Client Runners ----------------

int runServer(bool packed) {
  auto io = kj::setupAsyncIo();
  auto& waitScope = io.waitScope;
  auto addr = io.provider->getNetwork().parseAddress("127.0.0.1:0").wait(waitScope);
  auto listener = addr->listen();
  uint port = listener->getPort();
  std::printf("READY %u\n", port);
  std::fflush(stdout);

  auto conn = listener->accept().wait(waitScope);
  capnp::Capability::Client bootstrap = kj::heap<RpcInteropImpl>();

  if (!packed) {
    capnp::TwoPartyServer server(kj::mv(bootstrap));
    server.accept(*conn).wait(waitScope);
  } else {
    PackedAsyncMessageStream packedStream(*conn);
    capnp::TwoPartyVatNetwork network(packedStream, capnp::rpc::twoparty::Side::SERVER);
    auto rpcSystem = capnp::makeRpcServer(network, kj::mv(bootstrap));
    network.onDisconnect().wait(waitScope);
  }
  return 0;
}

void runClientSuite(RpcInterop::Client interop, kj::WaitScope& waitScope) {
  // 1. 3-hop 1-RTT promise pipelining: interop.calculator().evaluate(literal(42)).read()
  {
    auto calcReq = interop.calculatorRequest();
    auto calc = calcReq.send().getCalc();

    auto evalReq = calc.evaluateRequest();
    evalReq.getExpression().setLiteral(42.0);
    auto evalPromise = evalReq.send();
    auto readPromise = evalPromise.getValue().readRequest().send();
    double v = readPromise.wait(waitScope).getValue();
    KJ_REQUIRE(v == 42.0, "3-hop pipelined literal failed", v);
  }

  // 2. Pipelined operator + evaluate + read: 12 + 30 = 42
  {
    auto calc = interop.calculatorRequest().send().getCalc();
    auto opReq = calc.getOperatorRequest();
    opReq.setOp(Calculator::Operator::ADD);
    auto addFn = opReq.send().getFunc();

    auto evalReq = calc.evaluateRequest();
    auto call = evalReq.getExpression().initCall();
    call.setFunction(addFn);
    auto params = call.initParams(2);
    params[0].setLiteral(12.0);
    params[1].setLiteral(30.0);
    double v = evalReq.send().getValue().readRequest().send().wait(waitScope).getValue();
    KJ_REQUIRE(v == 42.0, "pipelined add failed", v);
  }

  // 3. WrappedValue nested struct pipelining
  {
    auto calc = interop.calculatorRequest().send().getCalc();
    auto wrapReq = calc.getWrappedRequest();
    wrapReq.getExpression().setLiteral(99.5);
    auto wrapPromise = wrapReq.send();
    auto readPromise = wrapPromise.getWrapped().getValue().readRequest().send();
    auto wrapRes = wrapPromise.wait(waitScope);
    KJ_REQUIRE(std::string(wrapRes.getWrapped().getLabel().cStr()) == "wrapped", "label mismatch");
    double v = readPromise.wait(waitScope).getValue();
    KJ_REQUIRE(v == 99.5, "wrapped pipelined value mismatch", v);
  }

  // 4. defFunction: f(x, y) = (x + y) * 2
  {
    auto calc = interop.calculatorRequest().send().getCalc();
    auto addOpReq = calc.getOperatorRequest();
    addOpReq.setOp(Calculator::Operator::ADD);
    auto addFn = addOpReq.send().getFunc();

    auto mulOpReq = calc.getOperatorRequest();
    mulOpReq.setOp(Calculator::Operator::MULTIPLY);
    auto mulFn = mulOpReq.send().getFunc();

    auto defReq = calc.defFunctionRequest();
    defReq.setParamCount(2);
    auto outerCall = defReq.getBody().initCall();
    outerCall.setFunction(mulFn);
    auto outerParams = outerCall.initParams(2);
    auto innerCall = outerParams[0].initCall();
    innerCall.setFunction(addFn);
    auto innerParams = innerCall.initParams(2);
    innerParams[0].setParameter(0);
    innerParams[1].setParameter(1);
    outerParams[1].setLiteral(2.0);

    auto fn = defReq.send().getFunc();
    auto callReq = fn.callRequest();
    auto callParams = callReq.initParams(2);
    callParams.set(0, 10.0);
    callParams.set(1, 5.0);
    double v = callReq.send().wait(waitScope).getValue();
    KJ_REQUIRE(v == 30.0, "defFunction direct call failed", v);
  }

  // 5. Passing C++-hosted Function callback to TypeScript server
  {
    uint32_t callbackCalls = 0;
    bool callbackReleased = false;
    {
      auto calc = interop.calculatorRequest().send().getCalc();
      Calculator::Function::Client cppFunc = kj::heap<TriplePlusOneImpl>(callbackCalls, callbackReleased);

      auto evalReq = calc.evaluateRequest();
      auto call = evalReq.getExpression().initCall();
      call.setFunction(cppFunc);
      auto params = call.initParams(1);
      params[0].setLiteral(7.0);
      double v = evalReq.send().getValue().readRequest().send().wait(waitScope).getValue();
      KJ_REQUIRE(v == 22.0, "C++ callback failed", v);
      KJ_REQUIRE(callbackCalls == 1, "expected 1 callback invocation", callbackCalls);
    }
  }

  // 6. Echo capability (Disembargo loopback + strict E-order: C++ -> TS -> C++)
  {
    std::vector<double> seenOrder;
    Calculator::Function::Client cppFunc = kj::heap<OrderRecordingFuncImpl>(seenOrder);
    auto echoReq = interop.echoFunctionRequest();
    echoReq.setFunc(cppFunc);
    auto echoPromise = echoReq.send();
    auto pipeFn = echoPromise.getFunc();

    auto pipe1Req = pipeFn.callRequest();
    pipe1Req.initParams(1).set(0, 1.0);
    auto pipe1 = pipe1Req.send();

    auto pipe2Req = pipeFn.callRequest();
    pipe2Req.initParams(1).set(0, 2.0);
    auto pipe2 = pipe2Req.send();

    auto resolvedFn = echoPromise.wait(waitScope).getFunc();

    auto direct3Req = pipeFn.callRequest();
    direct3Req.initParams(1).set(0, 3.0);
    auto direct3 = direct3Req.send();

    auto direct4Req = pipeFn.callRequest();
    direct4Req.initParams(1).set(0, 4.0);
    auto direct4 = direct4Req.send();

    KJ_REQUIRE(pipe1.wait(waitScope).getValue() == 4.0, "pipe1 failed");
    KJ_REQUIRE(pipe2.wait(waitScope).getValue() == 7.0, "pipe2 failed");
    KJ_REQUIRE(direct3.wait(waitScope).getValue() == 10.0, "direct3 failed");
    KJ_REQUIRE(direct4.wait(waitScope).getValue() == 13.0, "direct4 failed");
    KJ_REQUIRE(seenOrder.size() == 4, "expected 4 echo calls", seenOrder.size());
    KJ_REQUIRE(seenOrder[0] == 1.0 && seenOrder[1] == 2.0 && seenOrder[2] == 3.0 && seenOrder[3] == 4.0,
               "E-order violated across Disembargo");

    auto postReq = resolvedFn.callRequest();
    postReq.initParams(1).set(0, 5.0);
    KJ_REQUIRE(postReq.send().wait(waitScope).getValue() == 16.0, "resolvedFn call failed");
  }

  // 6b. Passing pipelined Value capability as previousResult parameter (receiverAnswer)
  {
    auto calc = interop.calculatorRequest().send().getCalc();
    auto opReq = calc.getOperatorRequest();
    opReq.setOp(Calculator::Operator::ADD);
    auto addFn = opReq.send().getFunc();

    auto firstEvalReq = calc.evaluateRequest();
    firstEvalReq.getExpression().setLiteral(10.0);
    auto firstVal = firstEvalReq.send().getValue();

    auto secondEvalReq = calc.evaluateRequest();
    auto call = secondEvalReq.getExpression().initCall();
    call.setFunction(addFn);
    auto params = call.initParams(2);
    params[0].setPreviousResult(firstVal);
    params[1].setLiteral(32.0);
    double v = secondEvalReq.send().getValue().readRequest().send().wait(waitScope).getValue();
    KJ_REQUIRE(v == 42.0, "previousResult pipelined param failed", v);
  }

  // 7. Capability release tracking
  {
    {
      auto tracked = interop.createTrackedRequest().send().getCap();
      auto pingRes = tracked.pingRequest().send().wait(waitScope);
      KJ_REQUIRE(std::string(pingRes.getReply().cStr()) == "pong", "ping reply mismatch");
      auto stats1 = interop.getStatsRequest().send().wait(waitScope);
      KJ_REQUIRE(stats1.getActiveTracked() == 1, "expected 1 active tracked cap");
    }
    auto waitRelReq = interop.waitForReleaseRequest();
    waitRelReq.setTargetCount(1);
    auto relRes = waitRelReq.send().wait(waitScope);
    KJ_REQUIRE(relRes.getReleased() >= 1, "expected tracked cap release");
    auto stats2 = interop.getStatsRequest().send().wait(waitScope);
    KJ_REQUIRE(stats2.getActiveTracked() == 0, "expected 0 active tracked caps after drop");
  }

  // 8. Finish cancellation (drop pending hold promise, verify TS AbortSignal fired)
  {
    {
      auto holdReq = interop.holdRequest();
      holdReq.setTag("cpp-cancel");
      auto holdPromise = holdReq.send();

      auto waitHoldReq = interop.waitForHoldRequest();
      waitHoldReq.setTag("cpp-cancel");
      auto started = waitHoldReq.send().wait(waitScope).getStarted();
      KJ_REQUIRE(started, "hold did not start");
      // holdPromise drops here -> C++ sends Finish to TypeScript!
    }
    auto waitCancelReq = interop.waitForCanceledHoldRequest();
    waitCancelReq.setTag("cpp-cancel");
    auto canceled = waitCancelReq.send().wait(waitScope).getCanceled();
    KJ_REQUIRE(canceled, "hold cancellation was not observed by TypeScript server");

    auto stats = interop.getStatsRequest().send().wait(waitScope);
    KJ_REQUIRE(stats.getCanceledHolds() >= 1, "expected canceledHolds >= 1");
  }

  // 9. Exception propagation: FAILED and UNIMPLEMENTED
  {
    bool caughtFailed = false;
    try {
      auto failReq = interop.failRequest();
      failReq.setMessage("boom-from-ts");
      failReq.send().wait(waitScope);
    } catch (const kj::Exception& e) {
      KJ_REQUIRE(e.getType() == kj::Exception::Type::FAILED, "expected FAILED exception type");
      std::string desc = e.getDescription().cStr();
      KJ_REQUIRE(desc.find("boom-from-ts") != std::string::npos, "missing error message", desc);
      caughtFailed = true;
    }
    KJ_REQUIRE(caughtFailed, "fail() did not throw");

    bool caughtUnimpl = false;
    try {
      interop.unimplementedOpRequest().send().wait(waitScope);
    } catch (const kj::Exception& e) {
      KJ_REQUIRE(e.getType() == kj::Exception::Type::UNIMPLEMENTED, "expected UNIMPLEMENTED exception type");
      caughtUnimpl = true;
    }
    KJ_REQUIRE(caughtUnimpl, "unimplementedOp() did not throw");
  }
}

int runClient(uint16_t port, bool packed) {
  auto io = kj::setupAsyncIo();
  auto& waitScope = io.waitScope;
  auto addr = io.provider->getNetwork().parseAddress("127.0.0.1", port).wait(waitScope);
  auto conn = addr->connect().wait(waitScope);

  if (!packed) {
    capnp::TwoPartyClient client(*conn);
    auto interop = client.bootstrap().castAs<RpcInterop>();
    runClientSuite(kj::mv(interop), waitScope);
  } else {
    PackedAsyncMessageStream packedStream(*conn);
    capnp::TwoPartyVatNetwork network(packedStream, capnp::rpc::twoparty::Side::CLIENT);
    auto rpcSystem = capnp::makeRpcClient(network);
    capnp::MallocMessageBuilder hostIdMsg;
    auto hostId = hostIdMsg.initRoot<capnp::rpc::twoparty::VatId>();
    hostId.setSide(capnp::rpc::twoparty::Side::SERVER);
    auto interop = rpcSystem.bootstrap(hostId).castAs<RpcInterop>();
    runClientSuite(kj::mv(interop), waitScope);
  }
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    if (argc < 2) {
      std::fprintf(stderr, "Usage: %s server [--packed] | client <port> [--packed]\n", argv[0]);
      return 2;
    }
    std::string mode = argv[1];
    if (mode == "server") {
      bool packed = argc >= 3 && std::string(argv[2]) == "--packed";
      return runServer(packed);
    }
    if (mode == "client" && argc >= 3) {
      uint16_t port = static_cast<uint16_t>(std::stoi(argv[2]));
      bool packed = argc >= 4 && std::string(argv[3]) == "--packed";
      return runClient(port, packed);
    }
    std::fprintf(stderr, "Invalid arguments\n");
    return 2;
  } catch (const kj::Exception& e) {
    std::fprintf(stderr, "kj::Exception: %s\n", e.getDescription().cStr());
    return 1;
  } catch (const std::exception& e) {
    std::fprintf(stderr, "std::exception: %s\n", e.what());
    return 1;
  }
}
