// MANIA PLAYER 的无状态规则工具。
//
// 这里的函数不读取页面控件，也不修改当前谱面。输入相同就一定返回
// 相同结果，因此可以安全地用于判定窗口、难度计算和自动化测试。
(() => {
  'use strict';

  /**
   * osu! 的三段线性 DifficultyRange。
   * value=0/5/10 时分别得到 min/mid/max；范围外继续按同一斜率外推。
   */
  function difficultyRange(value, minimum, middle, maximum) {
    if (value > 5) return middle + (maximum - middle) * (value - 5) / 5;
    if (value < 5) return middle + (middle - minimum) * (value - 5) / 5;
    return middle;
  }

  /** JavaScript Math.round 不使用 .NET 的“中点取偶”，这里显式兼容。 */
  function roundLikeDotNet(value) {
    const lower = Math.floor(value);
    const fraction = value - lower;
    if (fraction < 0.5) return lower;
    if (fraction > 0.5) return lower + 1;
    return lower % 2 === 0 ? lower : lower + 1;
  }

  /**
   * 兼容旧 .NET 4.0 Array.Sort 的 introsort 顺序。
   *
   * Mania 难度计算仍依赖这种不稳定排序处理同一毫秒的和弦。不要换成
   * JavaScript 原生稳定排序，否则部分旧谱面的星级会产生细小偏差。
   */
  function legacySortByRoundedStartTime(items, roundedTimes) {
    // The difficulty worker sorts integer indices using the same tie order.
    const compare = roundedTimes ? (left, right) => roundedTimes[left] - roundedTimes[right] : (left, right) => (
      roundLikeDotNet(left.time) - roundLikeDotNet(right.time)
    );

    const swap = (array, first, second) => {
      if (first !== second) [array[first], array[second]] = [array[second], array[first]];
    };

    const swapIfGreater = (array, first, second) => {
      if (first !== second && compare(array[first], array[second]) > 0) {
        swap(array, first, second);
      }
    };

    const downHeap = (array, index, count, offset) => {
      const value = array[offset + index - 1];
      while (index <= Math.floor(count / 2)) {
        let child = 2 * index;
        if (child < count && compare(array[offset + child - 1], array[offset + child]) < 0) {
          child++;
        }
        if (compare(value, array[offset + child - 1]) >= 0) break;
        array[offset + index - 1] = array[offset + child - 1];
        index = child;
      }
      array[offset + index - 1] = value;
    };

    const heapSort = (array, left, right) => {
      const count = right - left + 1;
      for (let index = Math.floor(count / 2); index >= 1; index--) {
        downHeap(array, index, count, left);
      }
      for (let index = count; index > 1; index--) {
        swap(array, left, left + index - 1);
        downHeap(array, 1, index - 1, left);
      }
    };

    const quickSort = (array, left, right, depthLimit) => {
      while (left < right) {
        if (depthLimit === 0) {
          heapSort(array, left, right);
          return;
        }

        let low = left;
        let high = right;
        const middle = low + ((high - low) >> 1);
        swapIfGreater(array, low, middle);
        swapIfGreater(array, low, high);
        swapIfGreater(array, middle, high);
        const pivot = array[middle];

        do {
          while (compare(array[low], pivot) < 0) low++;
          while (compare(pivot, array[high]) < 0) high--;
          if (low > high) break;
          if (low < high) swap(array, low, high);
          low++;
          high--;
        } while (low <= high);

        depthLimit--;
        if (high - left <= right - low) {
          if (left < high) quickSort(array, left, high, depthLimit);
          left = low;
        } else {
          if (low < right) quickSort(array, low, right, depthLimit);
          right = high;
        }
      }
    };

    if (items.length > 1) quickSort(items, 0, items.length - 1, 32);
    return items;
  }

  window.ManiaRules = Object.freeze({
    difficultyRange,
    roundLikeDotNet,
    legacySortByRoundedStartTime,
  });
})();
