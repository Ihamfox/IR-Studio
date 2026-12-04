// Host-side checks of the exact duration validation/expansion used on ESP32.
// g++ -std=c++11 -Wall -Wextra -Werror tests/firmware_signal_codec.cpp -o /tmp/ir-studio-codec-test
#include "../firmware/IRStudio/SignalCodec.h"
#include <assert.h>
#include <stdint.h>
#include <iostream>
#include <vector>

using namespace IRStudio;

void assertPreserved(const std::vector<uint32_t>& input) {
  uint16_t expanded[kMaxExpandedLength];
  size_t length = 0;
  assert(expandRaw(input.data(), input.size(), expanded,
                   kMaxExpandedLength, length) == RawStatus::Ok);
  // Reconstruct each original interval, checking parity as well as duration.
  size_t cursor = 0;
  uint64_t inputSum = 0, outputSum = 0;
  for (size_t i = 0; i < input.size(); ++i) {
    assert((cursor & 1) == (i & 1));
    uint32_t rebuilt = expanded[cursor++];
    while (rebuilt < input[i]) {
      assert(cursor + 1 < length);
      assert(expanded[cursor++] == 0);
      rebuilt += expanded[cursor++];
    }
    assert(rebuilt == input[i]);
    inputSum += input[i];
  }
  assert(cursor == length);
  for (size_t i = 0; i < length; ++i) outputSum += expanded[i];
  assert(inputSum == outputSum);
}

int main() {
  assertPreserved({9000, 4500, 560, 560, 560, 1690, 560});
  assertPreserved({65535, 65536, 130000, 1, 70000});
  assertPreserved({1, 130000, 1});
  assertPreserved(std::vector<uint32_t>(2048, 500));
  uint32_t duration = 999;
  uint32_t invalidZero[] = {100, 0, 100};
  assert(validateRaw(invalidZero, 3, duration) == RawStatus::Interval);
  uint32_t invalidLarge[] = {100, 130001, 100};
  assert(validateRaw(invalidLarge, 3, duration) == RawStatus::Interval);
  assert(validateRaw(invalidLarge, 2, duration) == RawStatus::Length);
  assert(validateRaw(nullptr, 3, duration) == RawStatus::Length);
  std::vector<uint32_t> tooMany(2049, 500);
  assert(validateRaw(tooMany.data(), tooMany.size(), duration) == RawStatus::Length);
  std::vector<uint32_t> tooLong(16, 130000);
  assert(validateRaw(tooLong.data(), tooLong.size(), duration) == RawStatus::FrameDuration);
  std::vector<uint32_t> boundary(20, 100000);
  assert(validateRaw(boundary.data(), boundary.size(), duration) == RawStatus::Ok);
  assert(duration == 2000000);
  boundary.push_back(1);
  assert(validateRaw(boundary.data(), boundary.size(), duration) == RawStatus::FrameDuration);
  uint16_t tiny[2];
  size_t expandedLength = 0;
  const uint32_t valid[] = {100, 100, 100};
  assert(expandRaw(valid, 3, tiny, 2, expandedLength) == RawStatus::OutputCapacity);
  assert(validTransmissionDuration(1000000, 5, 40, duration));
  assert(duration == 5160000);
  assert(validTransmissionDuration(1000000, 1, 40, duration));
  assert(duration == 1000000);
  assert(!validTransmissionDuration(2000000, 5, 40, duration));
  assert(!validTransmissionDuration(100, 0, 40, duration));
  assert(!validTransmissionDuration(100, 6, 40, duration));
  assert(!validTransmissionDuration(100, 1, 19, duration));
  // Exercise splitting on both marks and spaces across varied lengths.
  uint32_t random = 0xCAFEBABE;
  for (size_t run = 0; run < 500; ++run) {
    std::vector<uint32_t> data;
    for (size_t i = 0; i < 3 + run % 12; ++i) {
      random = random * 1664525U + 1013904223U;
      data.push_back(1 + random % 130000);
    }
    assertPreserved(data);
  }
  std::cout << "PASS: firmware duration limits, frame/repeat budgets, expansion parity and 500 varied sequences\n";
}
