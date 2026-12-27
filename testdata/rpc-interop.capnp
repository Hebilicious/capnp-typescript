@0xd4c8a1f39e7204b1;

using Cxx = import "/capnp/c++.capnp";
using Calc = import "calculator.capnp";

interface RpcInterop {
  calculator @0 () -> (calc :Calc.Calculator);
  fail @1 (message :Text) -> (ok :Bool);
  unimplementedOp @2 () -> (ok :Bool);
  hold @3 (tag :Text) -> (released :Bool) $Cxx.allowCancellation;
  waitForHold @4 (tag :Text) -> (started :Bool);
  releaseHold @5 (tag :Text) -> (ok :Bool);
  waitForCanceledHold @6 (tag :Text) -> (canceled :Bool);
  createTracked @7 () -> (cap :Tracked);
  waitForRelease @8 (targetCount :UInt32) -> (released :UInt32);
  getStats @9 () -> (activeTracked :UInt32, releasedTracked :UInt32, canceledHolds :UInt32);
  echoFunction @10 (func :Calc.Calculator.Function) -> (func :Calc.Calculator.Function);

  interface Tracked {
    ping @0 () -> (reply :Text);
  }
}
