#pragma once
#include <stddef.h>
#include <stdint.h>

namespace IRStudio {
constexpr uint32_t kQuietStartUs = 120000;
constexpr uint32_t kNecBoundaryUs = 8000;
constexpr uint32_t kNecMinimumEndGapUs = 16750;
constexpr size_t kNecFrameIntervals = 67;

enum class NecCaptureKind { None, Complete, RepeatOnly, Ambiguous };
struct NecCapture {
  NecCaptureKind kind = NecCaptureKind::None;
  size_t start = 0;
  uint32_t value = 0;
};

inline bool within(uint32_t value, uint32_t lo, uint32_t hi) {
  return value >= lo && value <= hi;
}

inline bool atObservedBoundary(const uint32_t* raw, size_t length, size_t index) {
  return index < length && index % 2 == 0 &&
      (index == 0 || raw[index - 1] >= kNecBoundaryUs);
}

inline bool endsAtObservedBoundary(const uint32_t* raw, size_t length, size_t end) {
  return end == length || (end < length && raw[end] >= kNecBoundaryUs);
}

// Timing windows follow the pinned IRremoteESP8266 NEC decoder.
// No header, bit, or duration is invented.
inline bool decodeNecFrameAt(const uint32_t* raw, size_t length,
                             size_t start, uint32_t& value) {
  if (!raw || !atObservedBoundary(raw, length, start) ||
      length - start < kNecFrameIntervals ||
      (start + kNecFrameIntervals != length &&
       raw[start + kNecFrameIntervals] < kNecMinimumEndGapUs) ||
      !within(raw[start], 6757, 11263) ||
      !within(raw[start + 1], 3322, 5538)) return false;
  value = 0;
  for (size_t bit = 0; bit < 32; ++bit) {
    const size_t i = start + 2 + bit * 2;
    if (!within(raw[i], 457, 763)) return false;
    value <<= 1;
    if (within(raw[i + 1], 1222, 2038)) value |= 1;
    else if (!within(raw[i + 1], 382, 638)) return false;
  }
  if (!within(raw[start + 66], 457, 763)) return false;
  return (((value >> 8) & 0xFFU) ^ (value & 0xFFU)) == 0xFFU;
}

inline bool isNecRepeatAt(const uint32_t* raw, size_t length, size_t start) {
  return raw && atObservedBoundary(raw, length, start) &&
      length - start >= 3 &&
      endsAtObservedBoundary(raw, length, start + 3) &&
      within(raw[start], 6757, 11263) &&
      within(raw[start + 1], 1642, 2738) &&
      within(raw[start + 2], 457, 763);
}

inline NecCapture inspectNecCapture(const uint32_t* raw, size_t length) {
  NecCapture result;
  if (!raw) return result;
  for (size_t start = 0; start < length; start += 2) {
    if (!atObservedBoundary(raw, length, start)) continue;
    uint32_t value = 0;
    if (decodeNecFrameAt(raw, length, start, value)) {
      if (result.kind == NecCaptureKind::Complete && result.value != value) {
        result.kind = NecCaptureKind::Ambiguous;
        return result;
      }
      if (result.kind != NecCaptureKind::Complete) {
        result.kind = NecCaptureKind::Complete;
        result.start = start;
        result.value = value;
      }
    } else if (result.kind == NecCaptureKind::None &&
               isNecRepeatAt(raw, length, start)) {
      result.kind = NecCaptureKind::RepeatOnly;
      result.start = start;
    }
  }
  return result;
}

inline bool quietStartReady(bool high, uint32_t lastEdge, uint32_t now) {
  return high && static_cast<uint32_t>(now - lastEdge) >= kQuietStartUs;
}

inline uint32_t remainingCaptureMs(uint32_t start, uint32_t timeout, uint32_t now) {
  const uint32_t elapsed = static_cast<uint32_t>(now - start);
  return elapsed >= timeout ? 0 : timeout - elapsed;
}

inline bool isPayloadFreeRepeat(bool repeat, uint16_t bits) {
  return repeat && bits == 0;
}
}  // namespace IRStudio
