@0xe7b49d10c3a56f28;

enum TestEnum {
  foo @0;
  bar @1;
  baz @2;
  qux @3;
  corge @4;
}

struct EmptyStruct {}

struct BitOnlyStruct {
  flag @0 :Bool = true;
}

struct ByteOnlyStruct {
  val @0 :Int8 = -9;
}

struct TwoByteOnlyStruct {
  val @0 :UInt16 = 4321;
}

struct FourByteOnlyStruct {
  val @0 :Int32 = -100000;
}

struct EightByteOnlyStruct {
  val @0 :UInt64 = 9876543210123;
}

struct PtrOnlyStruct {
  label @0 :Text = "ptr-default";
}

struct SubStruct {
  id @0 :Int64 = -42;
  tag @1 :Text = "sub-default";
  flag @2 :Bool = true;
  raw @3 :Data = 0x"cafe";
  nested :group {
    count @4 :UInt16 = 7;
    note @5 :Text = "group-default";
  }
}

struct DeepTree {
  label @0 :Text;
  weight @1 :Float64 = 1.25;
  branch :union {
    leaf @2 :Int32 = -77;
    pair :group {
      left @3 :DeepTree;
      right @4 :DeepTree;
    }
    children @5 :List(DeepTree);
  }
}

struct DefaultsAll {
  boolField @0 :Bool = true;
  int8Field @1 :Int8 = -123;
  int16Field @2 :Int16 = -12345;
  int32Field @3 :Int32 = -123456789;
  int64Field @4 :Int64 = -1234567890123456789;
  uint8Field @5 :UInt8 = 234;
  uint16Field @6 :UInt16 = 45678;
  uint32Field @7 :UInt32 = 3456789012;
  uint64Field @8 :UInt64 = 12345678901234567890;
  float32Field @9 :Float32 = -1234.5;
  float64Field @10 :Float64 = -123456.7890125;
  enumField @11 :TestEnum = qux;
  textField @12 :Text = "default-text";
  dataField @13 :Data = 0x"deadbeef";
  structField @14 :SubStruct = (id = 999, tag = "custom-sub", flag = false, raw = 0x"010203");
  boolList @15 :List(Bool) = [true, false, true, true, false, false, true, false, true];
  int32List @16 :List(Int32) = [-1, 0, 42, 2147483647, -2147483648];
  textList @17 :List(Text) = ["one", "two", "three"];
  structList @18 :List(SubStruct) = [(id = 1, tag = "a"), (id = 2, tag = "b", flag = false)];
  unionWithDefault :union {
    first @19 :UInt32 = 555;
    second @20 :Text = "u-second";
    grouped :group {
      gx @21 :Int16 = -321;
      gy @22 :Bool = true;
    }
  }
}

struct CorpusMessage {
  bFalse @0 :Bool = false;
  bTrue @1 :Bool = true;
  i8 @2 :Int8 = -17;
  u8 @3 :UInt8 = 201;
  i16 @4 :Int16 = -1025;
  u16 @5 :UInt16 = 65000;
  i32 @6 :Int32 = -500000;
  u32 @7 :UInt32 = 3000000000;
  i64 @8 :Int64 = -9000000000000;
  u64 @9 :UInt64 = 12345678901234567890;
  f32 @10 :Float32 = -3.25;
  f64 @11 :Float64 = 12345.625;
  enumVal @12 :TestEnum = baz;
  textVal @13 :Text = "corpus-default";
  dataVal @14 :Data = 0x"aabb";
  sub @15 :SubStruct;
  empty @16 :EmptyStruct;
  tree @17 :DeepTree;

  outerGroup :group {
    gFlag @18 :Bool = true;
    innerUnion :union {
      emptyArm @19 :Void;
      intArm @20 :Int64 = -88;
      textArm @21 :Text;
      deepGroup :group {
        code @22 :UInt32 = 77;
        payload @23 :Data;
      }
    }
  }

  topChoice :union {
    none @24 :Void;
    num @25 :Float64;
    subArm @26 :SubStruct;
    groupArm :group {
      a @27 :Int8;
      b @28 :Text;
      c @29 :Bool;
    }
  }

  voidList @30 :List(Void);
  boolList @31 :List(Bool);
  int8List @32 :List(Int8);
  uint8List @33 :List(UInt8);
  int16List @34 :List(Int16);
  uint16List @35 :List(UInt16);
  int32List @36 :List(Int32);
  uint32List @37 :List(UInt32);
  int64List @38 :List(Int64);
  uint64List @39 :List(UInt64);
  float32List @40 :List(Float32);
  float64List @41 :List(Float64);
  enumList @42 :List(TestEnum);
  textList @43 :List(Text);
  dataList @44 :List(Data);
  nestedIntList @45 :List(List(Int32));
  subList @46 :List(SubStruct);
  emptyList @47 :List(EmptyStruct);
  bitStructList @48 :List(BitOnlyStruct);
  byteStructList @49 :List(ByteOnlyStruct);
  twoByteStructList @50 :List(TwoByteOnlyStruct);
  fourByteStructList @51 :List(FourByteOnlyStruct);
  eightByteStructList @52 :List(EightByteOnlyStruct);
  ptrStructList @53 :List(PtrOnlyStruct);
}

struct EvolveOld {
  a @0 :UInt32 = 10;
  text @1 :Text = "v1";
  items @2 :List(ByteOnlyStruct);
}

struct EvolveNewItem {
  val @0 :Int8 = -9;
  extraNum @1 :Int64 = -999;
  extraText @2 :Text = "upgraded";
}

struct EvolveNew {
  a @0 :UInt32 = 10;
  text @1 :Text = "v1";
  items @2 :List(EvolveNewItem);
  b @3 :Int64 = -777;
  flag @4 :Bool = true;
  extra @5 :Text = "v2-extra";
  addedSub @6 :SubStruct = (id = 55, tag = "added");
}
