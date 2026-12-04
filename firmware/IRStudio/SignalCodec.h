#pragma once

#include <stddef.h>
#include <stdint.h>

// Portable helpers shared by the firmware and the host-side boundary tests.
namespace IRStudio {
constexpr size_t kMinRawLength = 3;
constexpr size_t kMaxRawLength = 2048;
constexpr uint32_t kMaxIntervalUs = 130000;
constexpr uint32_t kMaxFrameUs = 2000000;
constexpr uint32_t kMaxTransmissionUs = 10000000;
constexpr size_t kMaxExpandedLength = kMaxRawLength * 3;

enum class RawStatus { Ok, Length, Interval, FrameDuration, OutputCapacity };

inline RawStatus validateRaw(const uint32_t* raw, size_t length,
                             uint32_t& durationUs) {
  durationUs = 0;
  if (!raw || length < kMinRawLength || length > kMaxRawLength)
    return RawStatus::Length;
  for (size_t i = 0; i < length; ++i) {
    if (raw[i] == 0 || raw[i] > kMaxIntervalUs)
      return RawStatus::Interval;
    // All terms are positive and bounded. Check before addition.
    if (raw[i] > kMaxFrameUs - durationUs)
      return RawStatus::FrameDuration;
    durationUs += raw[i];
  }
  return RawStatus::Ok;
}

// IRsend::sendRaw accepts uint16_t durations. Splitting one interval into
// [65535, 0, remainder] preserves its original mark/space parity and duration.
// The zero is internal only; captured/exported intervals remain positive.
inline RawStatus expandRaw(const uint32_t* raw, size_t length,
                           uint16_t* output, size_t capacity,
                           size_t& expandedLength) {
  expandedLength = 0;
  uint32_t durationUs = 0;
  RawStatus status = validateRaw(raw, length, durationUs);
  if (status != RawStatus::Ok) return status;
  size_t needed = 0;
  for (size_t i = 0; i < length; ++i)
    needed += 1 + 2 * ((raw[i] - 1) / UINT16_MAX);
  if (!output || needed > capacity) return RawStatus::OutputCapacity;
  for (size_t i = 0; i < length; ++i) {
    uint32_t remaining = raw[i];
    while (remaining > UINT16_MAX) {
      output[expandedLength++] = UINT16_MAX;
      output[expandedLength++] = 0;
      remaining -= UINT16_MAX;
    }
    output[expandedLength++] = static_cast<uint16_t>(remaining);
  }
  return RawStatus::Ok;
}

inline bool validTransmissionDuration(uint32_t frameUs, uint8_t count,
                                      uint16_t gapMs, uint32_t& totalUs) {
  if (frameUs > kMaxFrameUs || count < 1 || count > 5 ||
      gapMs < 20 || gapMs > 1000) return false;
  const uint64_t total = static_cast<uint64_t>(frameUs) * count +
      static_cast<uint64_t>(gapMs) * 1000 * (count - 1);
  if (total > kMaxTransmissionUs) return false;
  totalUs = static_cast<uint32_t>(total);
  return true;
}
}  // namespace IRStudio
