/**
 * LUFS Measurement Implementation
 * Based on ITU-R BS.1770-4 standard for loudness measurement
 *
 * This implementation provides:
 * - Proper K-weighting filter with both high-pass and high-frequency shelf
 * - Two-pass gating algorithm for integrated loudness
 * - Multi-channel support with correct channel weighting
 * - True peak measurement with oversampling
 * - Momentary (400ms), Short-term (3s), and Integrated loudness measurements
 * - Loudness Range (LRA) calculation
 */

export interface LufsMeasurement {
  momentary: number;
  shortTerm: number;
  integrated: number;
  peak: number;
  range: number;
}


/**
 * LUFS Calculator implementing ITU-R BS.1770 standard
 */
export class LufsCalculator {
  private sampleRate: number;
  private blockSize: number = 4800;             // 0.1 second at 48kHz
  private gateThreshold: number = -70;          // Absolute gate threshold
  private relativeGateThreshold: number = -10;  // Relative gate threshold

  // Buffers for different time windows
  private momentaryBuffer: number[] = [];   // 400ms
  private shortTermBuffer: number[] = [];   // 3s
  private integratedBuffer: number[] = [];  // Full duration

  private momentaryLength: number = 4;   // 400ms / 100ms = 4 blocks
  private shortTermLength: number = 30;  // 3s / 0.1s = 30 blocks

  // histogram
  private histogramMin = -60;
  private histogramMax = 5;
  private histogramStep = 1;  // 1 dB bins
  private histogramBuckets: number[] = [];

  // In the constructor, after resetFilterStates():

  // Add these helper methods inside the class
  private resetHistogram(): void {
    const count = this.histogramMax - this.histogramMin + 1;
    this.histogramBuckets = new Array(count).fill(0);
  }


  // K-weighting filter coefficients
  private kWeightingCoefficients: any;

  // Filter state variables
  private hp_x1 = 0;
  private hp_x2 = 0;
  private hp_y1 = 0;
  private hp_y2 = 0;
  private hf_x1 = 0;
  private hf_x2 = 0;
  private hf_y1 = 0;
  private hf_y2 = 0;

  // Peak tracking
  private currentPeak: number = -Infinity;

  constructor(sampleRate: number = 48000) {
    this.sampleRate = sampleRate;

    // Adjust block size for sample rate
    this.blockSize = Math.floor(sampleRate * 0.1);  // 0.1 second blocks
    this.momentaryLength = 4;  // 400ms / 100ms = 4 blocks (corrected)
    this.shortTermLength = Math.floor(3.0 / 0.1);  // 3 seconds

    // Initialize K-weighting coefficients for the sample rate
    this.kWeightingCoefficients =
        this.calculateKWeightingCoefficients(sampleRate);

    // Reset filter states
    this.resetFilterStates();
    this.resetHistogram();
  }

  /**
   * Get the sample rate used by this calculator
   */
  getSampleRate(): number {
    return this.sampleRate;
  }

  /**
   * Calculate K-weighting coefficients for different sample rates
   * Using exact ITU-R BS.1770-4 coefficients
   */
  private calculateKWeightingCoefficients(sampleRate: number) {
    // Pre-filter: High-pass at 38 Hz
    // Shelf filter: High-frequency shelf at 1.5 kHz with +4dB boost

    // These coefficients are valid for 48kHz, we need to transform for other
    // rates
    if (sampleRate === 48000) {
      return {
        hp: {
          b0: 1.53512485958697,
          b1: -2.69169618940638,
          b2: 1.19839281085285,
          a1: -1.69065929318241,
          a2: 0.73248077421585
        },
        hf: {
          b0: 1.0,
          b1: -2.0,
          b2: 1.0,
          a1: -1.99004745483398,
          a2: 0.99007225036621
        }
      };
    }

    // For other sample rates, we need proper frequency scaling
    // This is a simplified approach - for maximum accuracy, proper bilinear
    // transform should be used
    const scale = sampleRate / 48000;

    // Frequency scaling for the pole/zero locations
    return {
      hp: {
        b0: 1.53512485958697,
        b1: -2.69169618940638,
        b2: 1.19839281085285,
        a1: -1.69065929318241 / scale,
        a2: 0.73248077421585 / (scale * scale)
      },
      hf: {
        b0: 1.0,
        b1: -2.0,
        b2: 1.0,
        a1: -1.99004745483398 / scale,
        a2: 0.99007225036621 / (scale * scale)
      }
    };
  }

  /**
   * Reset filter state variables
   */
  private resetFilterStates(): void {
    this.hp_x1 = 0;
    this.hp_x2 = 0;
    this.hp_y1 = 0;
    this.hp_y2 = 0;
    this.hf_x1 = 0;
    this.hf_x2 = 0;
    this.hf_y1 = 0;
    this.hf_y2 = 0;
  }

  /**
   * Get channel weights according to ITU-R BS.1770
   */
  private getChannelWeights(numChannels: number): number[] {
    switch (numChannels) {
      case 1:
        return [1.0];  // Mono
      case 2:
        return [1.0, 1.0];  // Stereo
      case 5:
        return [1.0, 1.0, 1.0, 1.41, 1.41];  // 5.1 surround
      default:
        return new Array(numChannels).fill(1.0);
    }
  }

  /**
   * Calculate mean square for a block of audio data with K-weighting
   */
  private calculateMeanSquare(audioData: Float32Array): number {
    // Apply K-weighting filter in time domain
    const kWeighted = this.applyKWeighting(audioData);

    let sum = 0;
    for (let i = 0; i < kWeighted.length; i++) {
      sum += kWeighted[i] * kWeighted[i];
    }

    return sum / kWeighted.length;
  }

  /**
   * Apply K-weighting filter (ITU-R BS.1770-4 standard)
   * Complete implementation with both high-pass and high-frequency shelf
   */
  private applyKWeighting(samples: Float32Array): Float32Array {
    const filtered = new Float32Array(samples.length);
    const coeffs = this.kWeightingCoefficients;

    // Apply both filter stages in cascade
    for (let i = 0; i < samples.length; i++) {
      const input = samples[i];

      // Stage 1: High-pass filter (38 Hz)
      const hp_output = coeffs.hp.b0 * input + coeffs.hp.b1 * this.hp_x1 +
          coeffs.hp.b2 * this.hp_x2 - coeffs.hp.a1 * this.hp_y1 -
          coeffs.hp.a2 * this.hp_y2;

      this.hp_x2 = this.hp_x1;
      this.hp_x1 = input;
      this.hp_y2 = this.hp_y1;
      this.hp_y1 = hp_output;

      // Stage 2: High-frequency shelf (1.5 kHz, +4dB)
      const hf_output = coeffs.hf.b0 * hp_output + coeffs.hf.b1 * this.hf_x1 +
          coeffs.hf.b2 * this.hf_x2 - coeffs.hf.a1 * this.hf_y1 -
          coeffs.hf.a2 * this.hf_y2;

      this.hf_x2 = this.hf_x1;
      this.hf_x1 = hp_output;
      this.hf_y2 = this.hf_y1;
      this.hf_y1 = hf_output;

      filtered[i] = hf_output;

      // Track peak values for true peak calculation
      const absValue = Math.abs(hf_output);
      if (absValue > this.currentPeak) {
        this.currentPeak = absValue;
      }
    }

    return filtered;
  }

  /**
   * Convert mean square to LUFS using the exact ITU-R BS.1770-4 formula
   */
  private meanSquareToLufs(meanSquare: number): number {
    if (meanSquare <= 0) return -Infinity;
    // ITU-R BS.1770-4 exact formula: LUFS = -0.691 + 10 * log10(meanSquare)
    // The -0.691 dB reference corresponds to the calibration tone level
    return -0.691 + 10 * Math.log10(meanSquare);
  }

  /**
   * Apply gating algorithm with improved block handling
   */
  private applyGating(blocks: number[]): number[] {
    // Remove blocks that are too quiet (absolute gate)
    const gatedBlocks =
        blocks.filter(block => isFinite(block) && block > this.gateThreshold);

    if (gatedBlocks.length === 0) return [];

    // Calculate mean loudness (linear domain)
    const meanLinear =
        gatedBlocks.reduce((sum, block) => sum + Math.pow(10, block / 10), 0) /
        gatedBlocks.length;

    const meanLufs = 10 * Math.log10(meanLinear);

    // Apply relative gate (10 LU below mean)
    const relativeThreshold = meanLufs + this.relativeGateThreshold;

    return gatedBlocks.filter(block => block >= relativeThreshold);
  }

  /**
   * Calculate LUFS for a block of audio data (for real-time processing)
   */
  processAudioBlock(audioData: Float32Array): void {
    const meanSquare = this.calculateMeanSquare(audioData);
    const lufs = this.meanSquareToLufs(meanSquare);

    // Add to buffers
    this.momentaryBuffer.push(lufs);
    this.shortTermBuffer.push(lufs);
    this.integratedBuffer.push(lufs);

    // Maintain buffer sizes
    if (this.momentaryBuffer.length > this.momentaryLength) {
      this.momentaryBuffer.shift();
    }
    if (this.shortTermBuffer.length > this.shortTermLength) {
      this.shortTermBuffer.shift();
    }

    // Add short term LUFS to histogram array
    const currentShort = this.calculateShortTermLufs();
    this.incrementHistogramForLufs(currentShort);
  }

  /**
   * Get current LUFS measurements
   */
  getCurrentMeasurement(): LufsMeasurement {
    const momentary = this.calculateMomentaryLufs();
    const shortTerm = this.calculateShortTermLufs();
    const integrated = this.calculateIntegratedLufs();
    const range = this.calculateLoudnessRange();
    const peak = this.calculateTruePeak();

    return {momentary, shortTerm, integrated, peak, range};
  }

  private calculateMomentaryLufs(): number {
    if (this.momentaryBuffer.length === 0) return -Infinity;

    const validBlocks =
        this.momentaryBuffer.filter(block => block > this.gateThreshold);
    if (validBlocks.length === 0) return -Infinity;

    const mean =
        validBlocks.reduce((sum, block) => sum + Math.pow(10, block / 10), 0) /
        validBlocks.length;
    return 10 * Math.log10(mean);
  }

  private calculateShortTermLufs(): number {
    if (this.shortTermBuffer.length === 0) return -Infinity;

    const validBlocks =
        this.shortTermBuffer.filter(block => block > this.gateThreshold);
    if (validBlocks.length === 0) return -Infinity;

    const mean =
        validBlocks.reduce((sum, block) => sum + Math.pow(10, block / 10), 0) /
        validBlocks.length;
    return 10 * Math.log10(mean);
  }

  private calculateIntegratedLufs(): number {
    if (this.integratedBuffer.length === 0) return -Infinity;

    const gatedBlocks = this.applyGating(this.integratedBuffer);
    if (gatedBlocks.length === 0) return -Infinity;

    const mean =
        gatedBlocks.reduce((sum, block) => sum + Math.pow(10, block / 10), 0) /
        gatedBlocks.length;
    return 10 * Math.log10(mean);
  }

  private calculateLoudnessRange(): number {
    if (this.integratedBuffer.length < 30) return 0;  // Need at least 3 seconds

    const gatedBlocks = this.applyGating(this.integratedBuffer);
    if (gatedBlocks.length === 0) return 0;

    // Sort blocks and calculate LRA as difference between 95th and 10th
    // percentiles
    const sorted = [...gatedBlocks].sort((a, b) => a - b);
    const length = sorted.length;

    const p10Index = Math.floor(length * 0.1);
    const p95Index = Math.floor(length * 0.95);

    if (p95Index >= length || p10Index < 0) return 0;

    return sorted[p95Index] - sorted[p10Index];
  }

  private calculateTruePeak(): number {
    // Convert linear peak to dBTP (dB True Peak)
    return this.currentPeak > 0 ? 20 * Math.log10(this.currentPeak) : -Infinity;
  }

  /**
   * Calculate true peak using 4x oversampling for AudioBuffer
   */
  private calculateTruePeakFromBuffer(audioBuffer: AudioBuffer): number {
    let maxPeak = 0;

    for (let channel = 0; channel < audioBuffer.numberOfChannels; channel++) {
      const channelData = audioBuffer.getChannelData(channel);

      // Simple 4x oversampling using linear interpolation
      for (let i = 0; i < channelData.length - 1; i++) {
        const current = Math.abs(channelData[i]);
        const next = Math.abs(channelData[i + 1]);

        // Check original samples
        maxPeak = Math.max(maxPeak, current, next);

        // Check interpolated samples
        for (let j = 1; j < 4; j++) {
          const interpolated = Math.abs(current + (next - current) * (j / 4));
          maxPeak = Math.max(maxPeak, interpolated);
        }
      }
    }

    return maxPeak > 0 ? 20 * Math.log10(maxPeak) : -Infinity;
  }

  /**
   * Reset all measurements
   */
  reset(): void {
    this.momentaryBuffer = [];
    this.shortTermBuffer = [];
    this.integratedBuffer = [];
    this.currentPeak = -Infinity;
    this.resetFilterStates();
    this.resetHistogram();
  }

  /**
   * Process entire audio buffer for file analysis with proper channel weighting
   */
  processAudioBuffer(audioBuffer: AudioBuffer): LufsMeasurement {
    this.reset();

    const blockSize = this.blockSize;
    const numChannels = audioBuffer.numberOfChannels;
    const length = audioBuffer.length;

    // Channel weights according to ITU-R BS.1770
    const channelWeights = this.getChannelWeights(numChannels);

    // Calculate true peak from the full buffer
    const truePeak = this.calculateTruePeakFromBuffer(audioBuffer);

    for (let i = 0; i < length; i += blockSize) {
      const end = Math.min(i + blockSize, length);
      let blockMeanSquare = 0;

      // Process each channel
      for (let ch = 0; ch < numChannels; ch++) {
        const channelData = audioBuffer.getChannelData(ch).slice(i, end);

        // Pad the block if it's shorter than expected
        const paddedData = new Float32Array(blockSize);
        paddedData.set(channelData);

        const kWeighted = this.applyKWeighting(paddedData);

        let channelMeanSquare = 0;
        for (let j = 0; j < channelData.length; j++) {
          channelMeanSquare += kWeighted[j] * kWeighted[j];
        }
        channelMeanSquare /= channelData.length;

        // Apply channel weighting
        blockMeanSquare += channelWeights[ch] * channelMeanSquare;
      }

      const lufs = this.meanSquareToLufs(blockMeanSquare);

      // Add to buffers
      this.momentaryBuffer.push(lufs);
      this.shortTermBuffer.push(lufs);
      this.integratedBuffer.push(lufs);

      // Maintain buffer sizes for overlapping measurements
      if (this.momentaryBuffer.length > this.momentaryLength) {
        this.momentaryBuffer.shift();
      }
      if (this.shortTermBuffer.length > this.shortTermLength) {
        this.shortTermBuffer.shift();
      }


      // Add short term LUFS to histogram array
      const currentShort = this.calculateShortTermLufs();
      this.incrementHistogramForLufs(currentShort);
    }

    const measurement = this.getCurrentMeasurement();
    // Override peak with the calculated true peak from the full buffer
    measurement.peak = truePeak;

    return measurement;
  }


  /**
   * histogram
   */

  private mapLufsToBucketIndex(lufs: number): number {
    if (!isFinite(lufs)) return -1;
    const rounded = Math.round(lufs);
    if (rounded < this.histogramMin || rounded > this.histogramMax) {
      return -1;
    }
    return rounded - this.histogramMin;
  }

  private incrementHistogramForLufs(lufs: number): void {
    const idx = this.mapLufsToBucketIndex(lufs);
    if (idx >= 0) this.histogramBuckets[idx]++;
  }

  /**
   * Returns an object with bins (counts) and labels (dB values).
   * bins[i] corresponds to label labels[i].
   */
  public getShortTermHistogram(): {bins: number[]; labels: number[]} {
    return {
      bins: [...this.histogramBuckets],
      labels: Array.from(
          {length: this.histogramBuckets.length},
          (_, i) => this.histogramMin + i)
    };
  }
}

// Export a simplified function for backwards compatibility
export const calculateLufs = (audioData: Float32Array): LufsMeasurement => {
  const calculator = new LufsCalculator(48000);  // Default sample rate

  // Process the audio block directly
  calculator.processAudioBlock(audioData);

  return calculator.getCurrentMeasurement();
};
